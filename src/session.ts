import "dotenv/config";
import { BUILT_BACKEND_URL } from "./build-config.js";
import { downloadMediaViaGalleryDl } from "./media.js";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import fs from "node:fs/promises";
import {
  configureStateClient,
  canCommentToday,
  recordComment,
  hasCommentedGlobal,
  recordCommentGlobal,
  recordFollowerSnapshot,
  generateAiComment,
  saveRefreshedCookies,
  hasReplied,
  recordReplied,
  findCommentContext,
  logError,
  writeLog,
  fetchAppConfig,
  fetchActiveCampaign,
  getCycles,
  updateCycles,
  fetchDueEngagementChecks,
  recordEngagementResult,
  fetchRecentCommentCount,
  type AppConfig,
  type AccountEntry,
  type KeywordEntry,
  type FlowSettings,
  type FlowStep,
  InsufficientBalanceError,
} from "./state.js";
import { humanPause, sleep } from "./util.js";
import { launchBrowser, launchBrowserWithCookies, type PuppeteerConfig } from "./x.js";
import { type Page } from "puppeteer";
import * as X from "./x.js";
import { NotLoggedInError } from "./x.js";
import * as Instagram from "./instagram.js";

const execFileAsync = promisify(execFile);

// Logs to console (server terminal + Electron GUI) and persists to DB.
// platform/context are optional — defaults to "system"/"session".
function log(message: string, platform: Platform | "system" = "system", context = "session", level: "info" | "warn" | "error" = "info", payload?: unknown): void {
  console.log(message);
  void writeLog(platform, context, level, message, payload);
}

/** Normalises any thrown value to an Error so we always have a .stack. */
function toError(e: unknown): Error {
  if (e instanceof Error) return e;
  const err = new Error(String((e as { message?: unknown })?.message ?? e));
  return err;
}

async function takeScreenshot(page: import("puppeteer").Page | null): Promise<string | undefined> {
  if (!page) return undefined;
  try {
    const buf = await page.screenshot({ encoding: "base64", type: "png", fullPage: false });
    return typeof buf === "string" ? buf : undefined;
  } catch { return undefined; }
}

type Platform = "x" | "instagram";

interface Post {
  id: string;
  url: string;
  text: string;
  datetime?: string | null;
  notifierHandle?: string | null;
}

function parseArgs(argv: string[]): { user: string | null; token: string | null } {
  const out: { user: string | null; token: string | null } = { user: null, token: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--user")   out.user   = argv[++i];
    if (a === "--token")  out.token  = argv[++i];
  }
  return out;
}

/** Extract post author handle from a post URL. Works for X (url contains /username/status/). */
function extractPostAuthor(postUrl: string | undefined): string | undefined {
  if (!postUrl) return undefined;
  // X: https://x.com/username/status/123 or https://twitter.com/username/status/123
  const xMatch = postUrl.match(/(?:x\.com|twitter\.com)\/([^/]+)\/status\//);
  if (xMatch) return xMatch[1].toLowerCase();
  return undefined;
}

// Module-level Chrome PID so the SIGTERM handler can kill it
let _activeChromePid: number | null = null;

// Cache follower counts per author to avoid repeated profile visits during search
const _followerCache = new Map<string, number>();

// ── Persistent bot state (survives restarts) ────────────────────────────────
// Split into per-platform files so X and IG flows never clobber each other.
interface XBotState {
  xIdleUntil?: number;
  xRateLimitTimestamps?: number[];
  savedAt?: number;
}
interface IgBotState {
  igIdleUntil?: number;
  igRateLimitTimestamps?: number[];
  savedAt?: number;
}
interface BotState extends XBotState, IgBotState {}

function botStatePath(platform?: "x" | "ig"): string {
  const dataPath = process.env.XAUTO_DATA_PATH ?? process.cwd();
  if (platform) return path.join(dataPath, `.bot-state-${platform}.json`);
  return path.join(dataPath, ".bot-state.json");
}

async function savePlatformState(platform: "x" | "ig", state: XBotState | IgBotState): Promise<void> {
  try {
    state.savedAt = Date.now();
    await fs.writeFile(botStatePath(platform), JSON.stringify(state), "utf8");
  } catch { /* non-critical */ }
}

async function loadPlatformState<T extends XBotState | IgBotState>(platform: "x" | "ig"): Promise<T> {
  try {
    const raw = await fs.readFile(botStatePath(platform), "utf8");
    const state = JSON.parse(raw) as T;
    if (state.savedAt && Date.now() - state.savedAt > 24 * 60 * 60 * 1000) return {} as T;
    return state;
  } catch { return {} as T; }
}

async function loadBotState(): Promise<BotState> {
  // Migrate: if legacy single file exists, read it and split into per-platform files
  try {
    const legacyPath = botStatePath();
    const raw = await fs.readFile(legacyPath, "utf8");
    const state = JSON.parse(raw) as BotState;
    if (state.savedAt && Date.now() - state.savedAt < 24 * 60 * 60 * 1000) {
      await savePlatformState("x", { xIdleUntil: state.xIdleUntil, xRateLimitTimestamps: state.xRateLimitTimestamps });
      await savePlatformState("ig", { igIdleUntil: state.igIdleUntil, igRateLimitTimestamps: state.igRateLimitTimestamps });
    }
    await fs.unlink(legacyPath).catch(() => {});
  } catch { /* no legacy file — fine */ }

  const [xState, igState] = await Promise.all([
    loadPlatformState<XBotState>("x"),
    loadPlatformState<IgBotState>("ig"),
  ]);
  return { ...xState, ...igState };
}

async function clearBotState(): Promise<void> {
  await Promise.all([
    fs.unlink(botStatePath("x")).catch(() => {}),
    fs.unlink(botStatePath("ig")).catch(() => {}),
    fs.unlink(botStatePath()).catch(() => {}), // legacy cleanup
  ]);
}

async function killProcessTree(pid: number | null | undefined): Promise<void> {
  if (!pid) return;
  if (process.platform === "win32") {
    try { await execFileAsync("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true }); } catch { /* best-effort */ }
    return;
  }
  try { process.kill(pid, "SIGKILL"); } catch { /* best-effort */ }
}

process.on("SIGTERM", () => {
  if (_activeChromePid) {
    try { process.kill(_activeChromePid, "SIGKILL"); } catch { /* ignore */ }
  }
  const done = writeLog("system", "session", "info", "[session] Stopped by user.")
    .catch(() => {});
  const timeout = new Promise<void>(resolve => setTimeout(resolve, 2000));
  void Promise.race([done, timeout]).then(() => process.exit(0));
});

async function generateReply({
  accountHandle, accountInstructions, postText, postUrl, platform, mediaData, personaText, campaignId,
}: {
  accountHandle: string; accountInstructions: string[];
  postText: string; postUrl: string; platform: Platform;
  mediaData?: { base64: string; contentType: string };
  personaText?: string;
  campaignId?: string;
}): Promise<string> {
  return generateAiComment({
    accountHandle, accountInstructions, postText, postUrl,
    platform: platform === "x" || platform === "instagram" ? platform : undefined,
    mediaData,
    ...(personaText ? { persona: personaText } : {}),
    ...(campaignId ? { campaignId } : {}),
  });
}

type BrowserProfile = { browser: string; profile: { dir: string; userDataDir: string } | null; serverMode?: boolean; platform?: string };

function dlMedia(postUrl: string, bp: BrowserProfile): Promise<{ base64: string; contentType: string; isVideo: boolean } | null> {
  // In server mode there's no local browser profile for gallery-dl to read cookies from.
  // Skip local download — the backend AI endpoint fetches media via URL instead.
  if (bp.serverMode) return Promise.resolve(null);
  const platform = (bp.platform ?? "system") as Platform | "system";
  const logFn = (msg: string, level: "info" | "warn" | "error" = "info") =>
    void writeLog(platform, "media", level, msg);
  return downloadMediaViaGalleryDl(postUrl, bp.browser, bp.profile?.userDataDir, bp.profile?.dir, logFn);
}

async function postReply(platform: Platform, page: Page, url: string, text: string): Promise<{ commentUrl?: string }> {
  if (platform === "x") return X.replyToPost(page, url, text);
  if (platform === "instagram") { await Instagram.replyToPost(page, url, text); return {}; }
  return {};
}

function defaultFlowSettings(): FlowSettings {
  return {
    mentionsCount: 5,
    scrollAfterMentionsSec: { min: 60, max: 120 },
    scrollAfterAccountSec: { min: 180, max: 300 },
    scrollAfterKeywordSec: { min: 60, max: 120 },
    scrollWaitPerPostMs: { min: 2000, max: 5000 },
    scrollBetweenCommentsSec: { min: 180, max: 360 }, // 3-6 minutes
  };
}

// After posting a comment, scroll home feed to look natural and space out comments
async function scrollAfterComment(platform: Platform, page: Page, flow: FlowSettings): Promise<void> {
  const range = flow.scrollBetweenCommentsSec ?? { min: 180, max: 360 };
  log(`[cooldown] Scrolling home for ${range.min}-${range.max}s before next comment`, platform, "scroll");
  await humanScroll(page, platform, range, flow.scrollWaitPerPostMs);
}

// Smooth-scroll by `totalY` pixels in small eased steps, like a real finger swipe.
async function smoothScrollBy(page: Page, totalY: number): Promise<void> {
  const distance = Math.abs(totalY);
  const direction = Math.sign(totalY);
  // Step size: 8–18px per frame, ~60fps feel
  const stepPx = Math.floor(Math.random() * 10) + 8;
  const steps = Math.ceil(distance / stepPx);
  for (let i = 0; i < steps; i++) {
    // Ease-in-out: slow at start and end, fast in the middle
    const t = i / steps;
    const ease = t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t;
    const dy = direction * stepPx * (0.4 + ease * 1.2);
    try { await page.evaluate((d) => window.scrollBy(0, d), dy); } catch { return; }
    await sleep(8 + Math.random() * 14); // ~10–22ms per step ≈ 50–100fps
  }
}

// Scroll the feed naturally for a randomised duration.
async function humanScroll(
  page: Page,
  platform: Platform,
  durationSec: { min: number; max: number },
  waitPerPostMs: { min: number; max: number },
): Promise<void> {
  const feedUrl = platform === "x" ? "https://x.com/home" : "https://www.instagram.com/";
  log(`[scroll] Navigating to feed: ${feedUrl}`, platform, "scroll");
  // Dismiss any "discard changes?" dialog that X shows when navigating away from compose
  page.once("dialog", dialog => dialog.dismiss().catch(() => {}));
  try {
    await page.goto(feedUrl, { waitUntil: "domcontentloaded" });
    // If X intercepted navigation and kept us on compose, click discard and retry
    if (page.url().includes("/compose/")) {
      log(`[scroll] Still on compose after navigation — clicking discard`, platform, "scroll");
      await page.$('[data-testid="confirmationSheetCancel"]')
        .then(btn => btn?.click())
        .catch(() => {});
      await humanPause(800, 1200);
      await page.goto(feedUrl, { waitUntil: "domcontentloaded" }).catch(() => {});
    }
    await humanPause(1500, 2500);
  } catch { /* ignore nav errors */ }

  const totalMs = (Math.floor(Math.random() * (durationSec.max - durationSec.min + 1)) + durationSec.min) * 1000;
  const end = Date.now() + totalMs;
  log(`[scroll] Scrolling feed for ~${Math.round(totalMs / 1000)}s (range: ${durationSec.min}–${durationSec.max}s)`, platform, "scroll");

  while (Date.now() < end) {
    // One "swipe" — 300–900px, broken into smooth steps
    const scrollAmt = Math.floor(Math.random() * 600) + 300;
    try { await smoothScrollBy(page, scrollAmt); } catch { break; }

    // Occasionally scroll back up a little (re-reading something)
    if (Math.random() < 0.12) {
      await sleep(300 + Math.random() * 500);
      await smoothScrollBy(page, -(Math.floor(Math.random() * 180) + 60)).catch(() => {});
    }

    await humanPause(waitPerPostMs.min, waitPerPostMs.max);
    if (Math.random() < 0.15) await humanPause(3000, 8000);
    if (Math.random() < 0.1) {
      try { await page.mouse.wheel({ deltaY: -(Math.floor(Math.random() * 150) + 50) }); } catch { break; }
      await humanPause(500, 1500);
    }
  }

  log(`[scroll] Done scrolling.`, platform, "scroll");

  // If X opened compose modal during scroll, navigate back to home
  if (page.url().includes("/compose/")) {
    log(`[scroll] Stuck on compose after scroll — navigating home`, platform, "scroll");
    await page.goto(feedUrl, { waitUntil: "domcontentloaded", timeout: 30000 }).catch(() => {});
    await humanPause(1000, 1500);
  }
}

// Reply to all unattended mentions, up to mentionsCount.
async function runMentionReplies(
  platform: Platform,
  page: Page,
  appConfig: AppConfig,
  mentionsCount: number,
  bp: BrowserProfile,
  flow: FlowSettings,
  personaText?: string,
  campaignId?: string,
  rateLimiter?: CommentRateLimiter,
): Promise<void> {
  const myHandle: string | null =
    platform === "x" ? (appConfig.xHandle?.trim() || null) : (appConfig.instagramHandle?.trim() || null);

  if (!myHandle) {
    log(`[mentions] No handle configured, skipping.`, platform, "mentions");
    return;
  }

  let candidates: Post[] = [];
  log(`[mentions] Fetching mentions for @${myHandle}...`, platform, "mentions");
  try {
    if (platform === "x") candidates = await X.getMentionReplies(page, myHandle);
    else candidates = await Instagram.getNotificationReplies(page);
  } catch (e) {
    const err = toError(e);
    log(`[mentions] Error fetching mentions: ${err.message}`, platform, "mentions", "warn");
    await logError(platform, "mentions", err.message, undefined, err.stack, await takeScreenshot(page));
    return;
  }

  candidates = candidates.slice(0, mentionsCount);
  if (!candidates.length) { log(`[mentions] No new mentions found.`, platform, "mentions"); return; }

  log(`[mentions] Found ${candidates.length} mention(s) to check (capped at ${mentionsCount}).`, platform, "mentions");
  let repliedCount = 0;

  for (const candidate of candidates) {
    if (!candidate.id) continue;

    log(`[mentions] Checking mention ${candidate.id} — navigating to ${candidate.url}`, platform, "mentions");

    if (await hasReplied(platform, candidate.id)) {
      log(`[mentions] Mention ${candidate.id} already replied — stopping.`, platform, "mentions");
      if (platform === "x") break;
      else continue;
    }

    await page.goto(candidate.url, { waitUntil: "domcontentloaded" });
    await humanPause(800, 1400);

    let mentionPostText = candidate.text;
    let mentionInstructions: string[] = [];
    let mentionSource: { source: "account" | "search"; accountHandle?: string; searchTerm?: string } | null = null;

    if (platform === "instagram" && candidate.notifierHandle) {
      const ctx = await Instagram.getPostContextForMention(page, myHandle, candidate.notifierHandle);
      if (ctx.threadText) {
        const lines = ctx.threadText.split("\n").filter(Boolean);
        const lastLine = lines[lines.length - 1] ?? "";
        if (lastLine.toLowerCase().startsWith(`${myHandle.toLowerCase()}:`)) {
          await recordReplied(platform, candidate.id);
          continue;
        }
        mentionPostText = ctx.threadText;
      }
      // Resolve instructions from the original post author (notifierHandle)
      const matchedInstaAccount = appConfig.instagramAccounts?.find(
        a => a.handle.replace(/^@/, "").toLowerCase() === candidate.notifierHandle!.toLowerCase()
      );
      if (matchedInstaAccount?.instructions?.length) {
        mentionInstructions = matchedInstaAccount.instructions;
        mentionSource = { source: "account", accountHandle: candidate.notifierHandle!.replace(/^@/, "") };
        log(`[mentions] Using account instructions for @${candidate.notifierHandle}`, platform, "mentions");
      } else {
        mentionInstructions = [];
        log(`[mentions] No account match for @${candidate.notifierHandle}`, platform, "mentions");
      }
    } else if (platform === "x") {
      const ctx = await X.getMentionContext(page, myHandle, candidate.id);
      if (ctx.alreadyReplied != null) {
        log(`[mentions] Our reply already present in thread for ${candidate.id} — skipping. Found: "${ctx.alreadyReplied}"`, platform, "mentions");
        await recordReplied(platform, candidate.id);
        break;
      }
      if (ctx.lastAuthor?.toLowerCase() === myHandle.toLowerCase()) {
        await recordReplied(platform, candidate.id);
        continue;
      }
      if (ctx.threadText) mentionPostText = ctx.threadText;

      // Resolve instructions: find which tracked account this mention chain started from.
      // Strategy 1: tracked account visible in thread authors directly.
      // Strategy 2: find our comment text in the thread, look up in DB to get the
      //             original post URL (which contains the tracked account handle).
      let matchedAccount: (typeof appConfig.xAccounts)[number] | undefined;

      const threadLines = ctx.threadText.split("\n").filter(Boolean);
      const threadAuthors = threadLines.map(l => l.split(":")[0]?.trim().toLowerCase());

      matchedAccount = (appConfig.xAccounts ?? []).find(
        a => threadAuthors.includes(a.handle.replace(/^@/, "").toLowerCase())
      );

      if (!matchedAccount) {
        // Our comment should appear in the thread as "{myHandle}: {text}".
        // Look it up in DB — the stored source/accountHandle/searchTerm tells us what triggered it.
        const myHandleLower = myHandle.replace(/^@/, "").toLowerCase();
        const ourCommentLine = threadLines.find(
          l => l.split(":")[0]?.trim().toLowerCase() === myHandleLower
        );
        const ourCommentText = ourCommentLine?.slice(ourCommentLine.indexOf(":") + 1).trim();
        if (ourCommentText) {
          const ctx = await findCommentContext("x", ourCommentText);
          if (ctx.source === "account" && ctx.accountHandle) {
            matchedAccount = (appConfig.xAccounts ?? []).find(
              a => a.handle.replace(/^@/, "").toLowerCase() === ctx.accountHandle!.toLowerCase()
            );
            if (matchedAccount) log(`[mentions] Resolved account via comment history (source=account): @${matchedAccount.handle}`, platform, "mentions");
          } else if (ctx.source === "search" && ctx.searchTerm) {
            // Search-originated chain — use keyword instructions if available
            const kw = (appConfig.xKeywords ?? []).find(k => k.term === ctx.searchTerm);
            mentionInstructions = kw?.instructions ?? [];
            mentionSource = { source: "search", searchTerm: ctx.searchTerm };
            log(`[mentions] Resolved via comment history (source=search, term="${ctx.searchTerm}")`, platform, "mentions");
          } else if (ctx.postUrl) {
            // Older record without source — fall back to extracting handle from URL
            const originalHandle = ctx.postUrl.match(/x\.com\/([^/]+)\/status\//)?.[1]?.toLowerCase();
            matchedAccount = (appConfig.xAccounts ?? []).find(
              a => a.handle.replace(/^@/, "").toLowerCase() === originalHandle
            );
            if (matchedAccount) log(`[mentions] Resolved account via postUrl fallback: @${matchedAccount.handle}`, platform, "mentions");
          }
        }
      }

      if (matchedAccount?.instructions?.length) {
        mentionInstructions = matchedAccount.instructions;
        mentionSource = { source: "account", accountHandle: matchedAccount.handle.replace(/^@/, "") };
        log(`[mentions] Using account instructions for @${matchedAccount.handle}`, platform, "mentions");
      } else if (!mentionInstructions.length) {
        mentionInstructions = [];
        log(`[mentions] No tracked account found`, platform, "mentions");
      }
    }

    if (rateLimiter && !rateLimiter.canComment()) {
      log(`[mentions] Rate limit reached — stopping`, platform, "mentions");
      break;
    }

    const mentionDl = await dlMedia(candidate.url, bp);

    let finalReply: string;
    try {
      finalReply = await generateReply({
        accountHandle: myHandle, accountInstructions: mentionInstructions,
        postText: mentionPostText, postUrl: candidate.url,
        platform, mediaData: mentionDl ?? undefined, personaText, campaignId,
      });
    } catch (e) {
      if (e instanceof InsufficientBalanceError) {
        log(`[mentions] Insufficient balance — stopping session`, platform, "mentions", "error");
        throw e;
      }
      const err = toError(e);
      log(`[mentions] AI error for ${candidate.id}: ${err.message}`, platform, "mentions", "error");
      await logError(platform, "reply", err.message, candidate.url, err.stack, await takeScreenshot(page));
      continue;
    }

    if (!finalReply) {
      log(`[mentions] AI returned empty reply for ${candidate.id}, skipping.`, platform, "mentions", "warn");
      continue;
    }

    let mentionCommentUrl: string | undefined;
    try {
      if (platform === "instagram" && candidate.notifierHandle) {
        await Instagram.replyToMention(page, candidate.url, finalReply, candidate.notifierHandle);
      } else {
        ({ commentUrl: mentionCommentUrl } = await postReply(platform, page, candidate.url, finalReply));
      }
    } catch (e) {
      const err = toError(e);
      log(`[mentions] Failed to post reply for ${candidate.id}: ${err.message}`, platform, "mentions", "error");
      await logError(platform, "reply", `Failed to post reply: ${err.message}`, candidate.url, err.stack, await takeScreenshot(page));
      continue;
    }

    await recordReplied(platform, candidate.id);
    // Also record into commentedPosts so future replies in this chain can trace the source
    const mentionMediaType = mentionDl ? (mentionDl.isVideo ? "video" : "image") : "text";
    await recordCommentGlobal(
      `${platform}:${candidate.id}`, candidate.url, finalReply,
      mentionSource?.source ?? "mention", mentionSource?.accountHandle, mentionSource?.searchTerm,
      platform, mentionMediaType, campaignId, mentionCommentUrl,
      extractPostAuthor(candidate.url),
    );
    repliedCount++;
    rateLimiter?.record(); rateLimiter?.emitStatus(platform);
    log(`[mentions] ✓ Replied to mention ${candidate.id}${rateLimiter ? ` (${rateLimiter.remaining()} left)` : ""}`, platform, "mentions");
    await scrollAfterComment(platform, page, flow);
  }

  log(`[mentions] Session done — ${repliedCount} replied.`, platform, "mentions");
}

// Comment on one account from the rotation cycle.
// Tries remaining-in-cycle accounts in random order until one succeeds,
// then falls back to already-done accounts if all remaining fail.
// Only gives up when every enabled account has been attempted this session.
async function runAccountComment(
  platform: Platform,
  page: Page,
  accounts: AccountEntry[],
  accountCycle: string[],
  bp: BrowserProfile,
  flow: FlowSettings,
  personaText?: string,
  campaignId?: string,
  rateLimiter?: CommentRateLimiter,
): Promise<{ newCycle: string[] }> {
  const enabled = accounts.filter(a => a.enabled !== false && a.handle?.trim());
  if (!enabled.length) {
    log(`[account] No enabled accounts.`, platform, "account");
    return { newCycle: accountCycle };
  }

  const shuffle = <T>(arr: T[]) => [...arr].sort(() => Math.random() - 0.5);
  const remaining = shuffle(enabled.filter(a => !accountCycle.includes(a.handle)));
  const done     = shuffle(enabled.filter(a =>  accountCycle.includes(a.handle)));
  // Try remaining-cycle accounts first, then fall back to already-done ones
  const toTry = [...remaining, ...done];

  log(`[account] ${enabled.length} enabled account(s). ${remaining.length} new in cycle, ${done.length} already done.`, platform, "account");

  // Tracks cycle additions as we go — "already commented" counts as done too
  let currentCycle = [...accountCycle];

  for (const acct of toTry) {
    const handle = acct.handle.replace(/^@/, "");
    const stateKey = `${platform}:${handle}`;
    const inRemaining = remaining.some(a => a.handle === acct.handle);
    log(`[account] Trying @${handle} (${inRemaining ? "new in cycle" : "cycle already done — fallback"})...`, platform, "account");

    if (!(await canCommentToday(stateKey))) {
      log(`[account] @${handle}: daily comment limit reached, skipping.`, platform, "account", "warn");
      continue;
    }

    log(`[account] @${handle}: fetching latest post...`, platform, "account");
    let newest: Post | null = null;
    if (platform === "instagram") {
      for (let attempt = 0; attempt < 5; attempt++) {
        let candidate: Post | null = null;
        try { candidate = await Instagram.getNewestPostForHandle(page, handle, []); } catch (e) {
          if (e instanceof Instagram.AccountUnavailableError) {
            log(`[account] @${handle}: account unavailable — skipping for this session`, platform, "account", "warn");
          }
          break;
        }
        if (!candidate) break;
        if (await hasCommentedGlobal(`instagram:${candidate.id}`)) {
          // Already commented on their latest — mark done in cycle
          log(`[account] @${handle}: already commented on latest post (Instagram), marking done in cycle.`, platform, "account");
          if (inRemaining && !currentCycle.includes(acct.handle)) currentCycle = [...currentCycle, acct.handle];
          break;
        }
        newest = candidate;
        break;
      }
    } else {
      try { newest = await X.getNewestPostForHandle(page, handle); } catch { /* ignore */ }
    }

    if (!newest) {
      log(`[account] @${handle}: no commentable post found, skipping.`, platform, "account", "warn");
      continue;
    }

    const globalId = `${platform}:${newest.id}`;
    if (platform === "x" && await hasCommentedGlobal(globalId)) {
      log(`[account] @${handle}: already commented on post ${newest.id} (${newest.url}), marking done in cycle.`, platform, "account");
      if (inRemaining && !currentCycle.includes(acct.handle)) currentCycle = [...currentCycle, acct.handle];
      continue;
    }

    // Live check — navigate to post and see if our handle already appears in the replies
    if (platform === "x") {
      try {
        await page.goto(newest.url, { waitUntil: "domcontentloaded", timeout: 20000 });
        await humanPause(800, 1400);
        const handleLower = handle.replace(/^@/, "").toLowerCase();
        const alreadyThere = await page.evaluate((h) =>
          Array.from(document.querySelectorAll("article")).some(a =>
            Array.from(a.querySelectorAll<HTMLAnchorElement>("a[href^='/']"))
              .some(link => (link.getAttribute("href") ?? "").split("/")[1]?.toLowerCase() === h)
          ), handleLower);
        if (alreadyThere) {
          log(`[account] @${handle}: reply already exists on post ${newest.id} (live check) — recording and skipping.`, platform, "account", "warn");
          await recordComment(stateKey, newest.id);
          if (inRemaining && !currentCycle.includes(acct.handle)) currentCycle = [...currentCycle, acct.handle];
          continue;
        }
      } catch { /* ignore — proceed with posting */ }
    }

    log(`[account] @${handle}: found post ${newest.id} — "${newest.text.slice(0, 100)}${newest.text.length > 100 ? "…" : ""}" (${newest.url})`, platform, "account");

    await humanPause(800, 1600);

    log(`[account] @${handle}: generating AI reply...`, platform, "account");

    const accountDl = await dlMedia(newest.url, bp);

    let finalReply: string;
    try {
      finalReply = await generateReply({
        accountHandle: handle, accountInstructions: acct.instructions,
        postText: newest.text, postUrl: newest.url,
        platform, mediaData: accountDl ?? undefined, personaText, campaignId,
      });
    } catch (e) {
      if (e instanceof InsufficientBalanceError) {
        log(`[account] Insufficient balance — stopping session`, platform, "account", "error");
        throw e;
      }
      const err = toError(e);
      log(`[account] @${handle}: AI error — ${err.message}`, platform, "account", "error");
      await logError(platform, "account", err.message, newest.url, err.stack, await takeScreenshot(page));
      continue;
    }

    if (!finalReply) {
      log(`[account] @${handle}: AI returned empty reply, skipping.`, platform, "account", "warn");
      continue;
    }

    log(`[account] @${handle}: AI reply → "${finalReply}"`, platform, "account");
    log(`[account] @${handle}: posting reply to ${newest.url}...`, platform, "account");

    let commentUrl: string | undefined;
    try {
      ({ commentUrl } = await postReply(platform, page, newest.url, finalReply));
    } catch (e) {
      const err = toError(e);
      const screenshot = (e as { screenshotBase64?: string })?.screenshotBase64;
      const screenshotPayload = screenshot ? { type: "screenshot", data: screenshot } : undefined;
      log(`[account] @${handle}: failed to post reply — ${err.message} (${newest.url})`, platform, "account", "error", screenshotPayload);
      await logError(platform, "account", `Failed to post reply: ${err.message}`, newest.url, err.stack, screenshot);
      // Even on failure, check if the reply actually landed — compose can stay open while reply is posted
      if (platform === "x") {
        try {
          await page.goto(newest.url, { waitUntil: "domcontentloaded", timeout: 15000 });
          const handleLower = handle.replace(/^@/, "").toLowerCase();
          const replyLanded = await page.evaluate((h) => {
            return Array.from(document.querySelectorAll("article")).some(a =>
              Array.from(a.querySelectorAll<HTMLAnchorElement>("a[href^='/']"))
                .some(link => (link.getAttribute("href") ?? "").split("/")[1]?.toLowerCase() === h)
            );
          }, handleLower);
          if (replyLanded) {
            log(`[account] @${handle}: reply confirmed landed on post ${newest.id} despite error — recording.`, platform, "account", "warn");
            await recordComment(stateKey, newest.id);
            await recordCommentGlobal(globalId, newest.url, finalReply, "account", handle, undefined, platform, accountDl ? (accountDl.isVideo ? "video" : "image") : "text", campaignId, undefined, handle.replace(/^@/, "").toLowerCase());
            const newCycle = inRemaining ? [...currentCycle, acct.handle] : [acct.handle];
            return { newCycle };
          }
        } catch { /* ignore — fall through to continue */ }
        try { await page.goto("https://x.com/home", { waitUntil: "domcontentloaded", timeout: 15000 }); } catch {}
      }
      continue;
    }

    await recordComment(stateKey, newest.id);
    const acctMediaType = accountDl ? (accountDl.isVideo ? "video" : "image") : "text";
    await recordCommentGlobal(globalId, newest.url, finalReply, "account", handle, undefined, platform, acctMediaType, campaignId, commentUrl, handle.replace(/^@/, "").toLowerCase());
    rateLimiter?.record(); rateLimiter?.emitStatus(platform);
    log(`[account] ✓ @${handle}: commented on post ${newest.id}${rateLimiter ? ` (${rateLimiter.remaining()} left)` : ""}`, platform, "account");
    await scrollAfterComment(platform, page, flow);

    // Advance cycle: remaining → append (keeping any already-marked-done accounts); done → reset to just this one
    const newCycle = inRemaining ? [...currentCycle, acct.handle] : [acct.handle];
    return { newCycle };
  }

  log(`[account] All ${enabled.length} accounts tried — no commentable posts found this session.`, platform, "account", "warn");
  return { newCycle: currentCycle };
}

// Search keywords from the rotation cycle, trying each until one yields a comment.
async function runKeywordSearch(
  platform: Platform,
  initialPage: Page,
  keywords: KeywordEntry[],
  keywordCycle: string[],
  bp: BrowserProfile,
  flow: FlowSettings,
  personaText?: string,
  campaignId?: string,
  rateLimiter?: CommentRateLimiter,
  searchFilters?: { minFollowers?: number; maxPostAgeMinutes?: number },
): Promise<{ newCycle: string[] }> {
  let page: Page = initialPage;
  const enabled = keywords.filter(k => k.enabled !== false && String(k.term || "").trim());
  if (!enabled.length) {
    log(`[search] No enabled keywords.`, platform, "search");
    return { newCycle: keywordCycle };
  }

  const shuffle = <T>(arr: T[]) => [...arr].sort(() => Math.random() - 0.5);
  const remaining = shuffle(enabled.filter(k => !keywordCycle.includes(k.term)));
  const done      = shuffle(enabled.filter(k =>  keywordCycle.includes(k.term)));
  const toTry = [...remaining, ...done];

  log(`[search] ${enabled.length} keyword(s). ${remaining.length} new in cycle, ${done.length} already done.`, platform, "search");

  let currentCycle = [...keywordCycle];

  let searchAttempts = 0;
  for (const kw of toTry) {
    const q = kw.term;
    const inRemaining = remaining.some(k => k.term === kw.term);
    log(`[search] Trying keyword "${q}" (${inRemaining ? "new in cycle" : "cycle already done — fallback"})...`, platform, "search");

    // Pause between searches to avoid X rate-limiting after rapid consecutive navigations
    if (searchAttempts > 0) await humanPause(4000, 9000);
    searchAttempts++;

    let foundPosts: Post[] = [];
    try {
      if (platform === "x") {
        const result = await X.searchLivePosts(page, q, { maxResults: 25, log: (msg) => log(msg, platform, "search") });
        foundPosts = result.posts;
        page = result.page;
      } else foundPosts = await Instagram.searchPosts(page, q, { maxResults: 25 });
    } catch (e) {
      const err = toError(e);
      const screenshot = (e as { screenshotBase64?: string })?.screenshotBase64;
      const screenshotError = (e as { screenshotError?: string })?.screenshotError;
      const pageInfo = (e as { pageInfo?: string })?.pageInfo;
      const payload = screenshot
        ? { type: "screenshot", data: screenshot, pageInfo }
        : { type: "screenshot-failed", reason: screenshotError ?? "not attempted", pageInfo };
      await writeLog(platform, "search", "warn", `[search] Fetch error for "${q}": ${err.message}`, payload);
      await logError(platform, "search", err.message, undefined, err.stack, screenshot ?? await takeScreenshot(page));
      continue;
    }

    if (foundPosts.length > 0) {
      log(`[search] Found ${foundPosts.length} posts for keyword "${q}".`, platform, "search");
    } else {
      log(`[search] No posts returned for "${q}".`, platform, "search", "warn");
    }

    let commentedThisKeyword = false;
    let allAlreadyCommented = foundPosts.length > 0;

    for (const post of foundPosts) {
      if (!post?.id || !post?.url) continue;
      const globalId = `${platform}:${post.id}`;
      let igPostAuthor = "";
      log(`[search] Checking post ${post.id}: ${post.url}`, platform, "search");
      if (await hasCommentedGlobal(globalId)) {
        log(`[search] Post ${post.id} already commented on — skipping.`, platform, "search");
        continue;
      }
      allAlreadyCommented = false;

      // Check post age if configured
      if (searchFilters?.maxPostAgeMinutes && post.datetime) {
        const postAge = (Date.now() - new Date(post.datetime).getTime()) / 60000;
        if (postAge > searchFilters.maxPostAgeMinutes) {
          log(`[search] Post ${post.id}: too old (${Math.round(postAge)}min > ${searchFilters.maxPostAgeMinutes}min) — skipping`, platform, "search");
          continue;
        }
      }

      // Check author follower count if configured (cached per author per session)
      if (searchFilters?.minFollowers) {
        const author = extractPostAuthor(post.url);
        if (author) {
          const cacheKey = `${platform}:${author}`;
          let count = _followerCache.get(cacheKey) ?? null;
          if (count === null) {
            try {
              const getFollowers = platform === "x" ? X.getFollowerCount : Instagram.getFollowerCount;
              count = await getFollowers(page, author);
              if (count !== null) _followerCache.set(cacheKey, count);
            } catch { /* non-critical */ }
          }
          if (count !== null && count < searchFilters.minFollowers) {
            log(`[search] Post ${post.id}: @${author} has ${count} followers (min ${searchFilters.minFollowers}) — skipping`, platform, "search");
            continue;
          }
          if (count !== null) log(`[search] Post ${post.id}: @${author} has ${count} followers — OK`, platform, "search");
        }
      }

      await humanPause(800, 1600);

      let postText = post.text;

      if (platform === "x") {
        await page.goto(post.url, { waitUntil: "domcontentloaded", timeout: 30000 });
        await humanPause(800, 1400);
        // Click "Show more" if the tweet is truncated
        await page.evaluate(() => {
          document.querySelectorAll<HTMLElement>("[data-testid='tweet-text-show-more-link'], span").forEach((el) => {
            if (el.innerText?.trim().toLowerCase() === "show more") el.click();
          });
        });
        await humanPause(300, 600);
        const extracted = await page.evaluate(() => {
          const el = document.querySelector<HTMLElement>("[data-testid='tweetText']");
          return el?.innerText?.trim() ?? "";
        });
        if (extracted) postText = extracted;
      } else if (platform === "instagram") {
        await page.goto(post.url, { waitUntil: "domcontentloaded" });
        await humanPause(800, 1400);
        await page.evaluate(() => {
          document.querySelectorAll<HTMLElement>("span, button").forEach((el) => {
            if (el.innerText?.trim() === "more") el.click();
          });
        });
        await humanPause(400, 700);

        const extracted = await page.evaluate(() => {
          const isMetaLine = (s: string) =>
            !s || s.length < 3 || /^(edited|sponsored|•)$/i.test(s) || /^\d+[smhd]$/.test(s) ||
            /^@?[a-z0-9._]{1,30}$/i.test(s);
          let caption = "";
          for (const el of Array.from(document.querySelectorAll<HTMLElement>("h1, article span, main span"))) {
            if (el.children.length > 2) continue;
            const raw = el.innerText?.trim() ?? "";
            const meaningful = raw.split("\n").filter(l => !isMetaLine(l.trim())).join("\n").trim();
            if (meaningful.length >= 20 && meaningful.length < 2000) { caption = meaningful; break; }
          }
          // Extract post author from og:url meta tag
          let author = "";
          const ogUrl = document.querySelector<HTMLMetaElement>('meta[property="og:url"]')?.content ?? "";
          const ogMatch = ogUrl.match(/instagram\.com\/([^/]+)\//);
          if (ogMatch) author = ogMatch[1].toLowerCase();
          return { caption, author };
        });

        if (extracted.caption) postText = extracted.caption;
        if (extracted.author) igPostAuthor = extracted.author;
      }

      log(`[search] Post ${post.id}: generating AI reply for "${q}"...`, platform, "search");
      const searchDl = await dlMedia(post.url, bp);

      if (rateLimiter && !rateLimiter.canComment()) {
        log(`[search] Rate limit reached — skipping`, platform, "search");
        break;
      }

      let finalReply: string;
      try {
        finalReply = await generateReply({
          accountHandle: `search:${q}`, accountInstructions: kw.instructions ?? [],
          postText, postUrl: post.url, platform, mediaData: searchDl ?? undefined, personaText, campaignId,
        });
      } catch (e) {
        if (e instanceof InsufficientBalanceError) {
          log(`[search] Insufficient balance — stopping session`, platform, "search", "error");
          throw e;
        }
        const err = toError(e);
        log(`[search] AI error for post ${post.id}: ${err.message}`, platform, "search", "error");
        await logError(platform, "search", err.message, post.url, err.stack, await takeScreenshot(page));
        continue;
      }

      if (!finalReply) continue;

      log(`[search] Post ${post.id}: AI reply → "${finalReply}"`, platform, "search");
      log(`[search] Post ${post.id}: posting reply...`, platform, "search");

      let srchCommentUrl: string | undefined;
      try {
        if (platform === "instagram") await Instagram.replyToPost(page, post.url, finalReply);
        else ({ commentUrl: srchCommentUrl } = await postReply(platform, page, post.url, finalReply));
      } catch (e) {
        const err = toError(e);
        const screenshot = (e as { screenshotBase64?: string })?.screenshotBase64;
        const screenshotPayload = screenshot ? { type: "screenshot", data: screenshot } : undefined;
        log(`[search] Failed to post to post ${post.id}: ${err.message}`, platform, "search", "error", screenshotPayload);
        await logError(platform, "search", `Failed to post reply: ${err.message}`, post.url, err.stack, screenshot);
        // Reset page to a known-good state so subsequent posts can still be attempted
        if (platform === "x") {
          try { await page.goto("https://x.com/home", { waitUntil: "domcontentloaded", timeout: 15000 }); } catch {}
        }
        continue;
      }

      const srchMediaType = searchDl ? (searchDl.isVideo ? "video" : "image") : "text";
      const postAuthor = extractPostAuthor(post.url) ?? (igPostAuthor || undefined);
      await recordCommentGlobal(globalId, post.url, finalReply, "search", undefined, q, platform, srchMediaType, campaignId, srchCommentUrl, postAuthor);
      rateLimiter?.record(); rateLimiter?.emitStatus(platform);
      log(`[search] ✓ Replied to post ${post.id} via keyword "${q}"${rateLimiter ? ` (${rateLimiter.remaining()} left)` : ""}`, platform, "search");
      await scrollAfterComment(platform, page, flow);
      commentedThisKeyword = true;
      const newCycle = inRemaining ? [...currentCycle, kw.term] : [kw.term];
      return { newCycle };
    }

    // If every post for this keyword was already commented on, mark it done in cycle
    if (!commentedThisKeyword && allAlreadyCommented && inRemaining && !currentCycle.includes(kw.term)) {
      log(`[search] All posts for "${q}" already commented — marking keyword done in cycle.`, platform, "search");
      currentCycle = [...currentCycle, kw.term];
    } else {
      log(`[search] No commentable posts for "${q}" — trying next keyword.`, platform, "search");
    }
  }

  log(`[search] All ${enabled.length} keywords tried — nothing to comment on this session.`, platform, "search", "warn");
  return { newCycle: currentCycle };
}

// ── Engagement checks ─────────────────────────────────────────────────────────

// Only process checks that are at least this many ms past their scheduled time.
const ENGAGEMENT_GRACE_MS = 0;

// Minimum time remaining before next session to start another check.
// One check takes ~5–10 min total; leave a buffer so we stop cleanly.
const ENGAGEMENT_MIN_WINDOW_MS = process.env.XAUTO_ENGAGEMENT_QUICK ? 60 * 1000 : 12 * 60 * 1000; // 1 min in quick mode, 12 min normal

// Scroll duration between consecutive checks (randomized).
const ENGAGEMENT_SCROLL_MIN_S = 20;   // 20s
const ENGAGEMENT_SCROLL_MAX_S = 60;   // 1 min

// Run engagement checks in a loop until stopAt is close.
// One check at a time: scroll home → visit post → dwell → scrape → scroll home → wait → repeat.
async function runEngagementLoop(platform: Platform, page: Page, stopAt: number): Promise<void> {
  const getEngagement = platform === "x" ? X.getPostEngagement : Instagram.getPostEngagement;
  const defaultFlow = defaultFlowSettings();
  let checked = 0;

  while (true) {
    const timeLeft = stopAt - Date.now();
    if (timeLeft < ENGAGEMENT_MIN_WINDOW_MS) {
      log(`[engagement] ${Math.round(timeLeft / 60000)}min until next session — stopping`, platform, "engagement");
      break;
    }

    // Fetch a fresh batch of due checks each iteration (new ones may have been scheduled)
    const quickPostId = process.env.XAUTO_ENGAGEMENT_POST_ID;
    let checks;
    try {
      checks = await fetchDueEngagementChecks(platform, quickPostId);
    } catch (e) {
      log(`[engagement] Failed to fetch checks: ${toError(e).message}`, platform, "engagement", "warn");
      break;
    }

    const ready = checks
      .filter(c => new Date(c.scheduledFor).getTime() + ENGAGEMENT_GRACE_MS < Date.now())
      .sort(() => Math.random() - 0.5);

    if (!ready.length) {
      if (quickPostId) {
        log(`[engagement] No due checks for post ${quickPostId} (${checks.length} total checks returned, grace=${ENGAGEMENT_GRACE_MS}ms)`, platform, "engagement");
      } else {
        log(`[engagement] No more due checks — done (${checked} checked this session)`, platform, "engagement");
      }
      break;
    }

    // Group all due checks for the same postUrl so we only visit once
    const check = ready[0];
    const samePost = ready.filter(c => c.postUrl === check.postUrl);
    const targetLabel = check.commentUrl ?? check.postUrl;
    log(`[engagement] Check ${checked + 1}: ${samePost.map(c => c.checkType).join("+")} for ${targetLabel}`, platform, "engagement");

    const isQuick = Boolean(process.env.XAUTO_ENGAGEMENT_QUICK);

    // 1. Scroll home feed before navigating (skip in quick mode)
    if (!isQuick) await humanScroll(page, platform, { min: 20, max: 50 }, defaultFlow.scrollWaitPerPostMs);

    // 2. Navigate to post, dwell, scrape — result applies to ALL checks for this post
    try {
      const result = await getEngagement(page, check.postUrl, check.commentText, check.commentUrl);
      if (!isQuick) await sleep(15000 + Math.floor(Math.random() * 20000)); // dwell after scrape
      for (const c of samePost) {
        await recordEngagementResult(c._id, result);
      }
      log(`[engagement] Done (${samePost.length} checks) — commentFound:${result.commentFound} commentLikes:${result.commentLikes} commentReplies:${result.commentReplies} commentViews:${result.commentViews}`, platform, "engagement");
    } catch (e) {
      log(`[engagement] Scrape failed: ${toError(e).message}`, platform, "engagement", "warn");
      for (const c of samePost) {
        await recordEngagementResult(c._id, { failed: true }).catch(() => {});
      }
    }

    // 3. Brief scroll home after leaving post (skip in quick mode)
    if (!isQuick) await humanScroll(page, platform, { min: 10, max: 25 }, defaultFlow.scrollWaitPerPostMs);
    checked += samePost.length;

    // 4. Scroll feed between checks (skip in quick mode)
    if (isQuick) continue;
    const scrollSec = ENGAGEMENT_SCROLL_MIN_S + Math.floor(Math.random() * (ENGAGEMENT_SCROLL_MAX_S - ENGAGEMENT_SCROLL_MIN_S));
    if (stopAt - Date.now() - scrollSec * 1000 < ENGAGEMENT_MIN_WINDOW_MS) break;
    log(`[engagement] Scrolling feed for ~${Math.round(scrollSec / 60)}min before next check`, platform, "engagement");
    await humanScroll(page, platform, { min: scrollSec, max: scrollSec + 10 }, defaultFlow.scrollWaitPerPostMs);
  }

  log(`[engagement] Loop ended for ${platform}`, platform, "engagement");
}

// Called at the end of the main _runSession (browser already warm and logged in).
async function runEngagementChecks(platform: Platform, page: Page): Promise<void> {
  // In a post-session context there's no scheduled next run known here,
  // so use a short window — just process what's ready right now (1 pass).
  const stopAt = Date.now() + 5 * 60 * 1000; // give 5 min max at end of session
  await runEngagementLoop(platform, page, stopAt);
}

// runEngagementOnlySession removed — engagement checks now run inline during
// X idle mode (runXIdleMode) and at the end of each platform's flow.

// ── X Notification Handling (inline, single-browser) ────────────────────────
// Checks the notification bell badge and replies to tracked accounts' new posts.
// Used during both flow mode (between steps) and idle mode.

// ── Comment rate limiter ─────────────────────────────────────────────────────
// Tracks comment timestamps to enforce "max N comments per M hours" across
// all comment actions (mentions, accounts, keywords, notifications).
class CommentRateLimiter {
  private timestamps: number[] = [];
  readonly maxComments: number;
  readonly windowMs: number;
  constructor(maxComments: number, windowMs: number) {
    this.maxComments = maxComments;
    this.windowMs = windowMs;
  }

  /** Seed with N existing comments spread across the window (from DB on startup) */
  seed(existingCount: number): void {
    const now = Date.now();
    for (let i = 0; i < existingCount; i++) {
      this.timestamps.push(now - Math.floor((this.windowMs * (existingCount - i)) / (existingCount + 1)));
    }
  }

  /** Restore exact timestamps from persisted state */
  restoreTimestamps(ts: number[]): void {
    const cutoff = Date.now() - this.windowMs;
    this.timestamps = ts.filter(t => t > cutoff);
  }

  /** Get current timestamps for persistence */
  getTimestamps(): number[] {
    this.prune();
    return [...this.timestamps];
  }

  canComment(): boolean {
    this.prune();
    return this.timestamps.length < this.maxComments;
  }

  record(): void {
    this.timestamps.push(Date.now());
  }

  remaining(): number {
    this.prune();
    return Math.max(0, this.maxComments - this.timestamps.length);
  }

  /** Human-readable description for logging */
  describe(): string {
    return `${this.remaining()}/${this.maxComments} in ${Math.round(this.windowMs / 3600000)}h`;
  }

  /** Emit rate limit state to GUI via stdout */
  emitStatus(platform: string): void {
    const used = this.maxComments - this.remaining();
    console.log(`[BOT_RATELIMIT] ${platform}:${used}:${this.maxComments}`);
  }

  private prune(): void {
    const cutoff = Date.now() - this.windowMs;
    this.timestamps = this.timestamps.filter(t => t > cutoff);
  }
}

// Brief pause after detecting badge before clicking — just enough for the notification to fully load
const NOTIFICATION_BELL_WAIT_MS = 3 * 1000; // 3 seconds

/**
 * Check the X notification badge and reply to any new posts from tracked accounts.
 * Returns true if the badge was highlighted (regardless of whether replies were posted).
 * Caller should navigate back to their desired page after this returns true.
 */
async function handleXNotifications(
  page: Page,
  trackedHandles: Set<string>,
  rawAccounts: AccountEntry[],
  personaText: string | undefined,
  campaignId: string | undefined,
  bp: BrowserProfile,
  rateLimiter?: CommentRateLimiter,
): Promise<boolean> {
  let highlighted = false;
  try {
    highlighted = await X.checkNotificationBellHighlighted(page);
  } catch {
    return false;
  }
  if (!highlighted) return false;

  log("[session] Notification badge detected — clicking bell", "x", "notification");
  await sleep(NOTIFICATION_BELL_WAIT_MS);

  // Click the bell to open notifications
  try {
    await X.clickNotificationBell(page);
    await humanPause(2000, 3000);
  } catch (e) {
    log(`[session] Error clicking bell: ${toError(e).message}`, "x", "notification", "warn");
    await X.navigateToNotifications(page).catch(() => {});
  }

  // Read top 5 notifications, find the first actionable one from a tracked account
  let notifications: Array<{ handle: string; postUrl: string; postId: string; text: string }> = [];
  try {
    notifications = await X.readTopNotificationPosts(page, 5);
  } catch (e) {
    log(`[session] Error reading notifications: ${toError(e).message}`, "x", "notification", "warn");
    return true;
  }

  if (!notifications.length) {
    log("[session] No post notifications found", "x", "notification");
    return true;
  }

  log(`[session] Found ${notifications.length} notification(s) — scanning for tracked accounts`, "x", "notification");

  // Find the first notification we should act on
  let notif: typeof notifications[0] | null = null;
  let handleLower = "";
  let acct: AccountEntry | undefined;
  let postUrl = "";
  let postId = "";
  let postText = "";

  for (const n of notifications) {
    const hl = n.handle.toLowerCase();

    // Not tracked — skip, keep looking
    if (!trackedHandles.has(hl)) {
      log(`[session] @${n.handle}: not tracked — skipping`, "x", "notification");
      continue;
    }

    // No post URL — shouldn't happen now but guard anyway
    if (!n.postUrl || !n.postId) {
      log(`[session] @${n.handle}: no post URL — skipping`, "x", "notification");
      continue;
    }

    const gid = `x:${n.postId}`;
    if (await hasCommentedGlobal(gid)) {
      log(`[session] @${n.handle}: already commented on ${n.postId} — all caught up`, "x", "notification");
      return true; // everything below this was already handled
    }

    // Found an actionable notification
    const a = rawAccounts.find(acc => acc.handle.replace(/^@/, "").toLowerCase() === hl);
    if (!a) { log(`[session] @${n.handle}: no account config — skipping`, "x", "notification"); continue; }

    notif = n; handleLower = hl; acct = a;
    postUrl = n.postUrl; postId = n.postId; postText = n.text;
    break;
  }

  if (!notif || !acct) {
    log("[session] No actionable notifications found", "x", "notification");
    return true;
  }

  const stateKey = `x:${handleLower}`;
  if (!(await canCommentToday(stateKey))) {
    log(`[session] @${notif.handle}: daily limit reached`, "x", "notification");
    return true;
  }

  if (rateLimiter && !rateLimiter.canComment()) {
    log(`[session] @${notif.handle}: rate limit reached (${rateLimiter.describe()})`, "x", "notification");
    return true;
  }

  // Navigate to post and extract full text
  try {
    await page.goto(postUrl, { waitUntil: "domcontentloaded", timeout: 30000 });
    await humanPause(800, 1400);
    await page.evaluate(() => {
      document.querySelectorAll<HTMLElement>("[data-testid='tweet-text-show-more-link'], span").forEach(el => {
        if (el.innerText?.trim().toLowerCase() === "show more") el.click();
      });
    });
    await humanPause(300, 600);
    const extracted = await page.evaluate(() => {
      const el = document.querySelector<HTMLElement>("[data-testid='tweetText']");
      return el?.innerText?.trim() ?? "";
    });
    if (extracted) postText = extracted;
  } catch (e) { log(`[session] @${notif.handle}: error loading post — skipping`, "x", "notification", "warn"); return true; }

  // Generate and post reply
  log(`[session] @${notif.handle}: generating reply for post ${postId}`, "x", "notification");
  const mediaDl = await dlMedia(postUrl, bp);

  let finalReply: string;
  try {
    finalReply = await generateReply({
      accountHandle: notif.handle, accountInstructions: acct.instructions ?? [],
      postText, postUrl, platform: "x",
      mediaData: mediaDl ?? undefined, personaText, campaignId,
    });
  } catch (e) {
    if (e instanceof InsufficientBalanceError) throw e;
    log(`[session] @${notif.handle}: AI error: ${toError(e).message}`, "x", "notification", "error");
    await logError("x", "notification", toError(e).message, postUrl, toError(e).stack, await takeScreenshot(page));
    return true;
  }

  if (!finalReply) { log(`[session] @${notif.handle}: AI returned empty — skipping`, "x", "notification", "warn"); return true; }

    log(`[session] @${notif.handle}: posting reply: "${finalReply}"`, "x", "notification");
    let commentUrl: string | undefined;
    try {
      ({ commentUrl } = await X.replyToPost(page, postUrl, finalReply));
    } catch (e) {
      const err = toError(e);
      const screenshot = (e as { screenshotBase64?: string })?.screenshotBase64;
      log(`[session] @${notif.handle}: reply failed: ${err.message}`, "x", "notification", "error");
      await logError("x", "notification", `Failed to post reply: ${err.message}`, postUrl, err.stack, screenshot ?? await takeScreenshot(page));
      return true;
    }

    await recordComment(stateKey, postId);
    const mediaType = mediaDl ? (mediaDl.isVideo ? "video" : "image") : "text";
    await recordCommentGlobal(`x:${postId}`, postUrl, finalReply, "account", notif.handle, undefined, "x", mediaType, campaignId, commentUrl, handleLower);
    rateLimiter?.record(); rateLimiter?.emitStatus("x");
    log(`[session] ✓ @${notif.handle}: commented on ${postId}${rateLimiter ? ` (${rateLimiter.describe()})` : ""}`, "x", "notification");
    await humanPause(1200, 2400);

  return true;
}

// ── X Idle Mode ─────────────────────────────────────────────────────────────
// Between sessions: doom scroll the home feed, watch for notifications,
// and process engagement checks — all in the same browser.

function randomIdleRefreshMs(): number {
  return (10 + Math.floor(Math.random() * 11)) * 60 * 1000; // 10-20 min
}
const IDLE_ENGAGEMENT_INTERVAL_MS = 10 * 60 * 1000; // check for due engagement every 10 min
const IDLE_ENGAGEMENT_WINDOW_MS = 15 * 60 * 1000; // give engagement loop up to 15 min per run

async function runXIdleMode(
  page: Page,
  idleUntil: number,
  appConfig: AppConfig,
  activeCampaign: Awaited<ReturnType<typeof fetchActiveCampaign>> | null,
  bp: BrowserProfile,
  flow: FlowSettings,
  rateLimiter?: CommentRateLimiter,
): Promise<void> {
  const remainingMin = Math.round((idleUntil - Date.now()) / 60000);
  // Signal main.ts to show countdown in the GUI
  console.log(`[BOT_SCHEDULED] ${idleUntil}`);

  // If rate limited, don't keep the browser open — return so caller closes it
  // and handles engagement-only sleep without a browser
  if (rateLimiter && !rateLimiter.canComment()) {
    log(`[idle] Rate limit exhausted (${rateLimiter.describe()}) — closing browser for idle`, "x", "idle");
    return;
  }

  log(`[idle] Entering X idle mode for ~${remainingMin}min`, "x", "idle");

  let nextPageRefreshAt = Date.now() + randomIdleRefreshMs();
  let lastEngagementCheck = 0;
  let lastConfigRefresh = Date.now();
  const CONFIG_REFRESH_MS = 5 * 60 * 1000; // refresh config every 5 min

  // Mutable tracked-account state (refreshed periodically)
  let currentAppConfig = appConfig;
  let currentCampaign = activeCampaign;

  let _lastMonitoredLog = "";
  function getTrackedState() {
    const rawAccounts: AccountEntry[] = currentCampaign
      ? currentCampaign.xAccountsEnriched
      : (currentAppConfig.xAccounts ?? []).filter((a: AccountEntry) => a.enabled !== false);
    const trackedHandles = new Set<string>(
      rawAccounts.map((a: AccountEntry) => a.handle.replace(/^@/, "").toLowerCase()).filter(Boolean)
    );
    // Log cycle change
    const key = [...trackedHandles].sort().join(",");
    if (key !== _lastMonitoredLog && trackedHandles.size) {
      log(`[idle] Monitoring ${trackedHandles.size} accounts: ${[...trackedHandles].map(h => "@" + h).join(", ")}`, "x", "idle");
      _lastMonitoredLog = key;
    }
    const personaText = currentCampaign?.xPersonaText ?? currentCampaign?.personaText ?? undefined;
    const campaignId = currentCampaign?._id;
    return { rawAccounts, trackedHandles, personaText, campaignId };
  }

  // Navigate to home feed to start
  try {
    page.once("dialog", dialog => dialog.dismiss().catch(() => {}));
    await page.goto("https://x.com/home", { waitUntil: "domcontentloaded", timeout: 30000 });
    await humanPause(1500, 2500);
  } catch { /* ignore nav errors */ }

  while (Date.now() < idleUntil) {
    if (idleUntil - Date.now() < 30000) break;

    // ── Refresh config periodically ──
    if (Date.now() - lastConfigRefresh > CONFIG_REFRESH_MS) {
      try {
        currentAppConfig = await fetchAppConfig();
        currentCampaign = await fetchActiveCampaign().catch(() => null);
        lastConfigRefresh = Date.now();
      } catch { /* keep old config */ }
    }

    const canComment = !rateLimiter || rateLimiter.canComment();

    // ── Rate limited: sleep + engagement only (no browser needed for scrolling) ──
    if (!canComment) {
      if (Date.now() - lastEngagementCheck > IDLE_ENGAGEMENT_INTERVAL_MS &&
          idleUntil - Date.now() > ENGAGEMENT_MIN_WINDOW_MS) {
        try {
          const checks = await fetchDueEngagementChecks("x");
          const hasDue = checks.some(c => new Date(c.scheduledFor).getTime() + ENGAGEMENT_GRACE_MS < Date.now());
          if (hasDue) {
            log("[idle] Rate limited — processing engagement checks only", "x", "idle");
            const engStopAt = Math.min(Date.now() + IDLE_ENGAGEMENT_WINDOW_MS, idleUntil - 60000);
            await runEngagementLoop("x", page, engStopAt);
          }
        } catch (e) {
          log(`[idle] Engagement check error: ${toError(e).message}`, "x", "idle", "warn");
        }
        lastEngagementCheck = Date.now();
      }
      // Sleep until next engagement check or rate limit window opens
      const sleepMs = Math.min(IDLE_ENGAGEMENT_INTERVAL_MS, idleUntil - Date.now() - 10000);
      if (sleepMs > 0) await sleep(sleepMs);
      continue;
    }

    const { rawAccounts, trackedHandles, personaText, campaignId } = getTrackedState();

    // ── 1. Check notifications (highest priority) ──
    if (trackedHandles.size) {
      try {
        const handled = await handleXNotifications(page, trackedHandles, rawAccounts, personaText, campaignId, bp, rateLimiter);
        if (handled) {
          page.once("dialog", dialog => dialog.dismiss().catch(() => {}));
          await page.goto("https://x.com/home", { waitUntil: "domcontentloaded", timeout: 30000 }).catch(() => {});
          await humanPause(1500, 2500);
          continue;
        }
      } catch (e) {
        if (e instanceof InsufficientBalanceError) throw e;
        log(`[idle] Notification check error: ${toError(e).message}`, "x", "idle", "warn");
      }
    }

    // ── 2. Process engagement checks if due ──
    if (Date.now() - lastEngagementCheck > IDLE_ENGAGEMENT_INTERVAL_MS &&
        idleUntil - Date.now() > ENGAGEMENT_MIN_WINDOW_MS) {
      try {
        const checks = await fetchDueEngagementChecks("x");
        const hasDue = checks.some(c => new Date(c.scheduledFor).getTime() + ENGAGEMENT_GRACE_MS < Date.now());
        if (hasDue) {
          log("[idle] Processing X engagement checks", "x", "idle");
          const engStopAt = Math.min(Date.now() + IDLE_ENGAGEMENT_WINDOW_MS, idleUntil - 60000);
          await runEngagementLoop("x", page, engStopAt);
          page.once("dialog", dialog => dialog.dismiss().catch(() => {}));
          await page.goto("https://x.com/home", { waitUntil: "domcontentloaded", timeout: 30000 }).catch(() => {});
          await humanPause(1500, 2500);
          lastEngagementCheck = Date.now();
          continue;
        }
      } catch (e) {
        log(`[idle] Engagement check error: ${toError(e).message}`, "x", "idle", "warn");
      }
      lastEngagementCheck = Date.now();
    }

    // ── 3. Page refresh if needed (random 10-20 min interval) ──
    if (Date.now() >= nextPageRefreshAt) {
      log("[idle] Refreshing home feed", "x", "idle");
      try {
        page.once("dialog", dialog => dialog.dismiss().catch(() => {}));
        await page.goto("https://x.com/home", { waitUntil: "domcontentloaded", timeout: 30000 });
        await humanPause(1500, 2500);
      } catch { /* ignore */ }
      nextPageRefreshAt = Date.now() + randomIdleRefreshMs();
    }

    // ── 4. Doom scroll in short chunks (checking notifications between chunks) ──
    const totalScrollS = 30 + Math.floor(Math.random() * 90); // 30s-2min
    const scrollEnd = Math.min(Date.now() + totalScrollS * 1000, idleUntil - 10000);
    while (Date.now() < scrollEnd) {
      const scrollAmt = Math.floor(Math.random() * 600) + 300;
      try { await smoothScrollBy(page, scrollAmt); } catch { break; }

      if (Math.random() < 0.12) {
        await sleep(300 + Math.random() * 500);
        await smoothScrollBy(page, -(Math.floor(Math.random() * 180) + 60)).catch(() => {});
      }

      const waitMs = flow.scrollWaitPerPostMs.min +
        Math.floor(Math.random() * (flow.scrollWaitPerPostMs.max - flow.scrollWaitPerPostMs.min));
      await sleep(waitMs);
      if (Math.random() < 0.15) await humanPause(3000, 8000);

      // Check notification badge — only if still under rate limit
      if (trackedHandles.size && (!rateLimiter || rateLimiter.canComment())) {
        const notifHighlighted = await X.checkNotificationBellHighlighted(page).catch(() => false);
        if (notifHighlighted) {
          try {
            await handleXNotifications(page, trackedHandles, rawAccounts, personaText, campaignId, bp, rateLimiter);
          } catch (e) {
            if (e instanceof InsufficientBalanceError) throw e;
            log(`[idle] Scroll notification error: ${toError(e).message}`, "x", "idle", "warn");
          }
          page.once("dialog", dialog => dialog.dismiss().catch(() => {}));
          await page.goto("https://x.com/home", { waitUntil: "domcontentloaded", timeout: 30000 }).catch(() => {});
          await humanPause(1500, 2500);
          break;
        }
      }
    }

    // ── 5. Random pause between scroll cycles ──
    const pauseMs = 5000 + Math.floor(Math.random() * 25000);
    if (Date.now() + pauseMs < idleUntil) {
      await sleep(pauseMs);
    }
  }

  log("[idle] Idle mode complete", "x", "idle");
}

export async function runSession(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const token = args.token ?? process.env.REPLY_GUY_TOKEN;
  if (!token) throw new Error("No auth token. Pass --token <jwt> or set REPLY_GUY_TOKEN.");

  const backendUrl = process.env.BACKEND_URL ?? BUILT_BACKEND_URL;
  configureStateClient(backendUrl, token);

  // Read shared config once — each loop iteration refreshes its own copy
  // Load persisted state from previous run
  const savedState = await loadBotState();
  if (savedState.savedAt) {
    log(`[session] Loaded saved state from ${Math.round((Date.now() - savedState.savedAt) / 60000)}min ago`, "system", "session");
  }

  // Save state to the correct per-platform file — no cross-platform clobbering.
  const persistXState = async (state: Partial<XBotState>) => {
    const current = await loadPlatformState<XBotState>("x");
    await savePlatformState("x", { ...current, ...state });
  };
  const persistIgState = async (state: Partial<IgBotState>) => {
    const current = await loadPlatformState<IgBotState>("ig");
    await savePlatformState("ig", { ...current, ...state });
  };
  // SIGTERM: the existing handler at top of file kills Chrome.
  // State is already persisted by persistXState/persistIgState calls during runtime — no extra save needed.

  const initialConfig = await fetchAppConfig();
  const platforms = initialConfig.platforms ?? { x: true, instagram: false };
  if (!platforms.x && !platforms.instagram) throw new Error("No platforms selected.");

  let localProfiles: Record<string, { dir: string; userDataDir: string }> = {};
  const defaultBrowser = (process.platform === "linux" || process.platform === "darwin") ? "chrome" : "opera-gx";
  let localBrowser = defaultBrowser;
  try {
    const dataPath = process.env.XAUTO_DATA_PATH ?? process.cwd();
    const raw = await fs.readFile(path.join(dataPath, "local-settings.json"), "utf8");
    const ls = JSON.parse(raw) as { platformProfiles?: typeof localProfiles; browser?: string };
    localProfiles = ls.platformProfiles ?? {};
    localBrowser = ls.browser ?? defaultBrowser;
  } catch { /* no settings file yet */ }

  const serverCookiesX = process.env.XAUTO_COOKIES_X ? JSON.parse(process.env.XAUTO_COOKIES_X) as Record<string, unknown>[] : null;
  const serverCookiesInsta = process.env.XAUTO_COOKIES_INSTAGRAM ? JSON.parse(process.env.XAUTO_COOKIES_INSTAGRAM) as Record<string, unknown>[] : null;
  const serverLocalStorageX = process.env.XAUTO_LOCALSTORAGE_X ? JSON.parse(process.env.XAUTO_LOCALSTORAGE_X) as Record<string, string> : null;
  const serverLocalStorageInsta = process.env.XAUTO_LOCALSTORAGE_INSTAGRAM ? JSON.parse(process.env.XAUTO_LOCALSTORAGE_INSTAGRAM) as Record<string, string> : null;
  const serverSessionStorageX = process.env.XAUTO_SESSIONSTORAGE_X ? JSON.parse(process.env.XAUTO_SESSIONSTORAGE_X) as Record<string, string> : null;
  const serverSessionStorageInsta = process.env.XAUTO_SESSIONSTORAGE_INSTAGRAM ? JSON.parse(process.env.XAUTO_SESSIONSTORAGE_INSTAGRAM) as Record<string, string> : null;
  const isServerMode = Boolean(serverCookiesX || serverCookiesInsta);
  const forceHeadless = process.env.XAUTO_HEADLESS === "true";

  const puppeteerConfig: PuppeteerConfig = {
    headless: forceHeadless || (initialConfig.headlessMode ?? false),
    browser: localBrowser as PuppeteerConfig["browser"],
    killRunningBrowserOnStart: false,
    slowMoMs: 0,
  };

  // Idle-first: if resuming from a break, X starts in idle mode (consumed after first use)
  const idleFirstUntil = process.env.XAUTO_IDLE_FIRST_UNTIL ? Number(process.env.XAUTO_IDLE_FIRST_UNTIL) : undefined;
  delete process.env.XAUTO_IDLE_FIRST_UNTIL; // consume — prevent re-triggering on subsequent cycles

  // Helper: get session interval from campaign/config
  async function getSessionInterval(): Promise<number> {
    let minM = 45, maxM = 90;
    try {
      const campRes = await fetch(`${backendUrl}/api/campaigns/active`, { headers: { Authorization: `Bearer ${token}` } });
      if (campRes.ok) {
        const camp = await campRes.json() as { sessionIntervalMin?: number; sessionIntervalMax?: number } | null;
        if (camp?.sessionIntervalMin) { minM = camp.sessionIntervalMin; maxM = camp.sessionIntervalMax ?? camp.sessionIntervalMin; }
      }
    } catch { /* defaults */ }
    if (minM === 45) {
      try {
        const res = await fetch(`${backendUrl}/api/state/timing`, { headers: { Authorization: `Bearer ${token}` } });
        if (res.ok) { const d = await res.json() as { min?: number; max?: number }; minM = d.min ?? 45; maxM = d.max ?? 90; }
      } catch { /* defaults */ }
    }
    return (Math.floor(Math.random() * (maxM - minM + 1)) + minM) * 60 * 1000;
  }

  log(`[session] Starting — platforms: ${JSON.stringify(platforms)}`, "system", "session");

  // ── X loop: flow → idle (doom scroll + notifications + engagement) → repeat ──
  const xLoop = async () => {
    if (!platforms.x) return;
    if (isServerMode && !serverCookiesX?.length) return;

    // Resume from saved state or env var
    const xResumeUntil = (savedState.xIdleUntil && savedState.xIdleUntil > Date.now() + 30000)
      ? savedState.xIdleUntil
      : (idleFirstUntil && idleFirstUntil > Date.now() + 30000) ? idleFirstUntil : undefined;

    if (xResumeUntil) {
      log(`[session] X: resuming idle for ~${Math.round((xResumeUntil - Date.now()) / 60000)}min`, "x", "session");
      console.log(`[BOT_STATUS] x:idle:${xResumeUntil}`);
      try {
        const appConfig = await fetchAppConfig();
        const activeCampaign = await fetchActiveCampaign().catch(() => null);
        const flow: FlowSettings = { ...defaultFlowSettings(), ...(appConfig.flowSettings ?? {}) };
        const bp: BrowserProfile = { browser: localBrowser, profile: localProfiles["x"] ?? null, serverMode: isServerMode, platform: "x" };
        // Launch browser just for idle
        const launched = serverCookiesX
          ? await launchBrowserWithCookies(serverCookiesX, puppeteerConfig.headless, serverLocalStorageX ?? undefined, serverSessionStorageX ?? undefined)
          : await launchBrowser(puppeteerConfig, localProfiles["x"] ?? null, "run-x-");
        try {
          await X.ensureLoggedIn(launched.page);
          await runXIdleMode(launched.page, xResumeUntil!, appConfig, activeCampaign, bp, flow);
        } finally {
          try { await launched.cleanup(); } catch {}
          await killProcessTree(launched.browser?.process?.()?.pid ?? null);
        }
      } catch (e) {
        if (e instanceof InsufficientBalanceError || e instanceof NotLoggedInError) throw e;
        log(`[session] X idle-first error: ${toError(e).message}`, "x", "session", "error");
      }
      // Clear saved idle time so it doesn't re-trigger on next restart
      await persistXState({ xIdleUntil: undefined });
    }

    // Rate limiter persists across cycles (tracks time window)
    let xRateLimiter: CommentRateLimiter | null = null;

    while (true) {
      const intervalMs = await getSessionInterval();
      const idleStopAt = Date.now() + intervalMs;
      const cycles = await getCycles();

      try {
        const appConfig = await fetchAppConfig();
        const activeCampaign = await fetchActiveCampaign().catch(() => null);
        const flow: FlowSettings = { ...defaultFlowSettings(), ...(appConfig.flowSettings ?? {}) };
        if (activeCampaign) {
          const campCooldownMin = (activeCampaign as unknown as Record<string, unknown>).commentCooldownMin as number | undefined;
          const campCooldownMax = (activeCampaign as unknown as Record<string, unknown>).commentCooldownMax as number | undefined;
          if (campCooldownMin || campCooldownMax) {
            flow.scrollBetweenCommentsSec = { min: campCooldownMin ?? 180, max: campCooldownMax ?? 360 };
          }
        }

        // Create/update rate limiter from campaign settings (X-specific)
        const xMaxComments = (activeCampaign as Record<string, unknown> | null)?.xMaxCommentsPerWindow as number | undefined ?? 3;
        const xWindowHours = (activeCampaign as Record<string, unknown> | null)?.xCommentWindowHours as number | undefined ?? 2;
        if (!xRateLimiter || xRateLimiter.maxComments !== xMaxComments || xRateLimiter.windowMs !== xWindowHours * 3600000) {
          xRateLimiter = new CommentRateLimiter(xMaxComments, xWindowHours * 3600000);
          // Restore timestamps from saved state first, then fill gaps from DB
          if (savedState.xRateLimitTimestamps?.length) {
            xRateLimiter.restoreTimestamps(savedState.xRateLimitTimestamps);
            log(`[session] X rate limiter restored ${xRateLimiter.getTimestamps().length} timestamps from state`, "x", "session");
          }
          try {
            const recent = await fetchRecentCommentCount("x", xWindowHours * 3600000);
            const restored = xRateLimiter.getTimestamps().length;
            if (recent > restored) { xRateLimiter.seed(recent - restored); log(`[session] X rate limiter seeded with ${recent - restored} additional from DB`, "x", "session"); }
          } catch { /* non-critical */ }
        }

        // Emit rate limit and correct status
        xRateLimiter.emitStatus("x");
        if (xRateLimiter.canComment()) {
          console.log(`[BOT_STATUS] x:running`);
        } else {
          console.log(`[BOT_STATUS] x:idle:${idleStopAt}`);
        }

        // Save idle target to state so it persists across restarts
        await persistXState({ xIdleUntil: idleStopAt, xRateLimitTimestamps: xRateLimiter.getTimestamps() });

        await runPlatformFlow("x", appConfig, activeCampaign, flow, cycles, {
          puppeteerConfig, localProfiles, localBrowser, isServerMode,
          platformCookies: serverCookiesX ?? null,
          platformLocalStorage: serverLocalStorageX,
          platformSessionStorage: serverSessionStorageX,
          idleStopAt,
          rateLimiter: xRateLimiter,
        });

        // Save updated rate limit timestamps after flow
        await persistXState({ xRateLimitTimestamps: xRateLimiter.getTimestamps() });
        console.log(`[BOT_STATUS] x:idle:${idleStopAt ?? Date.now() + 3600000}`);
      } catch (err) {
        const e = toError(err);
        if (e instanceof InsufficientBalanceError || e instanceof NotLoggedInError) throw e;
        log(`[session] X cycle error: ${e.message} — retrying in 60s`, "x", "session", "error");
        console.log(`[BOT_STATUS] x:error`);
        await sleep(60000);
      }
    }
  };

  // ── Instagram loop: flow → sleep → repeat (no idle mode, browser opens/closes each cycle) ──
  const igLoop = async () => {
    if (!platforms.instagram) return;
    if (isServerMode && !serverCookiesInsta?.length) return;

    // Resume from saved state or env var
    const igResumeUntil = (savedState.igIdleUntil && savedState.igIdleUntil > Date.now() + 30000)
      ? savedState.igIdleUntil
      : (idleFirstUntil && idleFirstUntil > Date.now() + 30000) ? idleFirstUntil : undefined;

    if (igResumeUntil) {
      const waitMs = igResumeUntil - Date.now();
      log(`[session] Instagram: resuming idle for ~${Math.round(waitMs / 60000)}min`, "instagram", "session");
      console.log(`[BOT_STATUS] instagram:idle:${igResumeUntil}`);
      // During wait, run engagement checks periodically
      const engEnd = igResumeUntil;
      while (Date.now() < engEnd - 60000) {
        try {
          const checks = await fetchDueEngagementChecks("instagram");
          const hasDue = checks.some(c => new Date(c.scheduledFor).getTime() < Date.now());
          if (hasDue) {
            log("[session] Instagram: running engagement checks during wait", "instagram", "engagement");
            const launched = serverCookiesInsta
              ? await launchBrowserWithCookies(serverCookiesInsta, puppeteerConfig.headless, serverLocalStorageInsta ?? undefined, serverSessionStorageInsta ?? undefined)
              : await launchBrowser(puppeteerConfig, localProfiles["instagram"] ?? null, "run-instagram-");
            try {
              await Instagram.ensureLoggedIn(launched.page);
              await runEngagementLoop("instagram", launched.page, Math.min(Date.now() + IDLE_ENGAGEMENT_WINDOW_MS, engEnd - 60000));
            } finally {
              try { await launched.cleanup(); } catch {}
              await killProcessTree(launched.browser?.process?.()?.pid ?? null);
            }
          }
        } catch { /* non-critical */ }
        // Sleep before next engagement check
        const sleepMs = Math.min(IDLE_ENGAGEMENT_INTERVAL_MS, engEnd - Date.now() - 30000);
        if (sleepMs > 0) await sleep(sleepMs);
      }
      await persistIgState({ igIdleUntil: undefined });
    }

    let igRateLimiter: CommentRateLimiter | null = null;

    while (true) {
      const intervalMs = await getSessionInterval();
      const cycles = await getCycles();

      try {
        const appConfig = await fetchAppConfig();
        const activeCampaign = await fetchActiveCampaign().catch(() => null);
        const flow: FlowSettings = { ...defaultFlowSettings(), ...(appConfig.flowSettings ?? {}) };
        if (activeCampaign) {
          const campCooldownMin = (activeCampaign as unknown as Record<string, unknown>).commentCooldownMin as number | undefined;
          const campCooldownMax = (activeCampaign as unknown as Record<string, unknown>).commentCooldownMax as number | undefined;
          if (campCooldownMin || campCooldownMax) {
            flow.scrollBetweenCommentsSec = { min: campCooldownMin ?? 180, max: campCooldownMax ?? 360 };
          }
        }

        const igMaxComments = (activeCampaign as Record<string, unknown> | null)?.igMaxCommentsPerWindow as number | undefined ?? 3;
        const igWindowHours = (activeCampaign as Record<string, unknown> | null)?.igCommentWindowHours as number | undefined ?? 2;
        if (!igRateLimiter || igRateLimiter.maxComments !== igMaxComments || igRateLimiter.windowMs !== igWindowHours * 3600000) {
          igRateLimiter = new CommentRateLimiter(igMaxComments, igWindowHours * 3600000);
          if (savedState.igRateLimitTimestamps?.length) {
            igRateLimiter.restoreTimestamps(savedState.igRateLimitTimestamps);
            log(`[session] IG rate limiter restored ${igRateLimiter.getTimestamps().length} timestamps from state`, "instagram", "session");
          }
          try {
            const recent = await fetchRecentCommentCount("instagram", igWindowHours * 3600000);
            const restored = igRateLimiter.getTimestamps().length;
            if (recent > restored) { igRateLimiter.seed(recent - restored); }
          } catch { /* non-critical */ }
        }

        igRateLimiter.emitStatus("instagram");
        if (igRateLimiter.canComment()) {
          console.log(`[BOT_STATUS] instagram:running`);
        } else {
          const igIdleEnd = Date.now() + intervalMs;
          console.log(`[BOT_STATUS] instagram:idle:${igIdleEnd}`);
        }

        await persistIgState({ igRateLimitTimestamps: igRateLimiter.getTimestamps() });

        await runPlatformFlow("instagram", appConfig, activeCampaign, flow, cycles, {
          puppeteerConfig, localProfiles, localBrowser, isServerMode,
          platformCookies: serverCookiesInsta ?? null,
          platformLocalStorage: serverLocalStorageInsta,
          platformSessionStorage: serverSessionStorageInsta,
          rateLimiter: igRateLimiter,
        });
        // Save updated rate limit after flow
        await persistIgState({ igRateLimitTimestamps: igRateLimiter?.getTimestamps() });
      } catch (err) {
        const e = toError(err);
        if (e instanceof InsufficientBalanceError || e instanceof NotLoggedInError) throw e;
        log(`[session] Instagram cycle error: ${e.message} — retrying in 60s`, "instagram", "session", "error");
        console.log(`[BOT_STATUS] instagram:error`);
        await sleep(60000);
        continue;
      }

      // Sleep between Instagram cycles (engagement checks during sleep)
      const sleepEnd = Date.now() + intervalMs;
      await persistIgState({ igIdleUntil: sleepEnd, igRateLimitTimestamps: igRateLimiter?.getTimestamps() });
      console.log(`[BOT_STATUS] instagram:idle:${sleepEnd}`);
      log(`[session] Instagram: sleeping ~${Math.round(intervalMs / 60000)}min before next flow`, "instagram", "session");
      while (Date.now() < sleepEnd - 60000) {
        try {
          const checks = await fetchDueEngagementChecks("instagram");
          const hasDue = checks.some(c => new Date(c.scheduledFor).getTime() < Date.now());
          if (hasDue) {
            log("[session] Instagram: running engagement checks during sleep", "instagram", "engagement");
            const launched = serverCookiesInsta
              ? await launchBrowserWithCookies(serverCookiesInsta, puppeteerConfig.headless, serverLocalStorageInsta ?? undefined, serverSessionStorageInsta ?? undefined)
              : await launchBrowser(puppeteerConfig, localProfiles["instagram"] ?? null, "run-instagram-");
            try {
              await Instagram.ensureLoggedIn(launched.page);
              await runEngagementLoop("instagram", launched.page, Math.min(Date.now() + IDLE_ENGAGEMENT_WINDOW_MS, sleepEnd - 60000));
            } finally {
              try { await launched.cleanup(); } catch {}
              await killProcessTree(launched.browser?.process?.()?.pid ?? null);
            }
          }
        } catch { /* non-critical */ }
        const waitMs = Math.min(IDLE_ENGAGEMENT_INTERVAL_MS, sleepEnd - Date.now() - 30000);
        if (waitMs > 0) await sleep(waitMs);
      }
    }
  };

  // Run both platforms in parallel — each is an independent infinite loop
  // Process exits when either throws a fatal error (balance/login)
  const results = await Promise.allSettled([xLoop(), igLoop()]);
  for (const r of results) {
    if (r.status === "rejected") throw r.reason;
  }
}

// Runs flow steps for a single platform. For X, also enters idle mode if idleStopAt is set.
// Browser is opened at the start and closed at the end.
async function runPlatformFlow(
  platform: Platform,
  appConfig: AppConfig,
  activeCampaign: Awaited<ReturnType<typeof fetchActiveCampaign>> | null,
  flow: FlowSettings,
  cycles: Awaited<ReturnType<typeof getCycles>>,
  opts: {
    puppeteerConfig: PuppeteerConfig;
    localProfiles: Record<string, { dir: string; userDataDir: string }>;
    localBrowser: string;
    isServerMode: boolean;
    platformCookies: Record<string, unknown>[] | null;
    platformLocalStorage: Record<string, string> | null | undefined;
    platformSessionStorage: Record<string, string> | null | undefined;
    idleStopAt?: number;
    idleOnly?: boolean;
    rateLimiter?: CommentRateLimiter;
  },
): Promise<void> {
  const { puppeteerConfig, localProfiles, localBrowser, isServerMode, platformCookies, platformLocalStorage, platformSessionStorage, idleStopAt, idleOnly, rateLimiter } = opts;
  const profileInfo = localProfiles[platform] ?? null;
  log(`[session] ── Starting ${platform.toUpperCase()} (${platformCookies ? "server/cookie mode" : `profile: ${profileInfo?.dir ?? "Default"}`}, browser: ${localBrowser}) ──`, platform, "session");

  let browser = null as Awaited<ReturnType<typeof launchBrowser>>["browser"] | null;
  let page: Awaited<ReturnType<typeof launchBrowser>>["page"] | null = null;
  let chromePid: number | null = null;
  let cleanup: () => Promise<void> = async () => {
    try { if (browser) await browser.close(); } catch { /* ignore */ }
  };

  // If rate limit is already exhausted, skip flow — no browser needed.
  // Just sleep and process engagement checks when due (opening browser briefly for each).
  if (rateLimiter && !rateLimiter.canComment()) {
    log(`[session] ${platform.toUpperCase()} rate limit exhausted (${rateLimiter.describe()}) — sleeping, no browser`, platform, "session");
    const sleepUntil = idleStopAt && idleStopAt > Date.now() ? idleStopAt : Date.now() + 30 * 60 * 1000;
    while (Date.now() < sleepUntil - 30000) {
      // Check if rate limit opened up — if so, break out and let caller start a real flow
      if (rateLimiter.canComment()) {
        log(`[session] ${platform.toUpperCase()} rate limit window opened — resuming`, platform, "session");
        break;
      }
      // Check for due engagement — open browser briefly if needed
      if (sleepUntil - Date.now() > ENGAGEMENT_MIN_WINDOW_MS) {
        try {
          const checks = await fetchDueEngagementChecks(platform);
          const hasDue = checks.some(c => new Date(c.scheduledFor).getTime() + ENGAGEMENT_GRACE_MS < Date.now());
          if (hasDue) {
            log(`[session] ${platform.toUpperCase()} opening browser for engagement checks`, platform, "engagement");
            const launched = platformCookies
              ? await launchBrowserWithCookies(platformCookies, puppeteerConfig.headless, platformLocalStorage ?? undefined, platformSessionStorage ?? undefined)
              : await launchBrowser(puppeteerConfig, profileInfo, `run-${platform}-`);
            try {
              if (platform === "x") await X.ensureLoggedIn(launched.page);
              else await Instagram.ensureLoggedIn(launched.page);
              const engStopAt = Math.min(Date.now() + IDLE_ENGAGEMENT_WINDOW_MS, sleepUntil - 60000);
              await runEngagementLoop(platform, launched.page, engStopAt);
            } finally {
              try { await launched.cleanup(); } catch {}
              await killProcessTree(launched.browser?.process?.()?.pid ?? null);
            }
          }
        } catch { /* non-critical */ }
      }
      // Sleep before next check
      const waitMs = Math.min(IDLE_ENGAGEMENT_INTERVAL_MS, sleepUntil - Date.now() - 10000);
      if (waitMs > 0) await sleep(waitMs);
    }
    return;
  }

  let platformCycles = { ...cycles };
  const accountCycleKey = (platform === "x" ? "xAccountCycle" : "instagramAccountCycle") as keyof typeof cycles;
  const keywordCycleKey = (platform === "x" ? "xKeywordCycle" : "instagramKeywordCycle") as keyof typeof cycles;

  try {
    const launched = platformCookies
      ? await launchBrowserWithCookies(platformCookies, puppeteerConfig.headless, platformLocalStorage ?? undefined, platformSessionStorage ?? undefined)
      : await launchBrowser(puppeteerConfig, profileInfo, `run-${platform}-`);
    browser = launched.browser;
    page = launched.page;
    cleanup = launched.cleanup;
    chromePid = browser?.process?.()?.pid ?? null;
    _activeChromePid = chromePid;

    if (platform === "x") await X.ensureLoggedIn(page);
    else await Instagram.ensureLoggedIn(page);
    log(`[session] Logged in to ${platform} successfully.`, platform, "auth");

    // Snapshot follower count at session start
    if (activeCampaign) {
      const myHandle = platform === "x" ? appConfig.xHandle : appConfig.instagramHandle;
      if (myHandle) {
        try {
          const getFollowers = platform === "x" ? X.getFollowerCount : Instagram.getFollowerCount;
          const count = await getFollowers(page, myHandle);
          if (count !== null) {
            await recordFollowerSnapshot(activeCampaign._id, platform as "x" | "instagram", count);
            log(`[session] ${platform} follower count: ${count}`, platform, "session");
          }
        } catch { /* non-critical */ }
      }
    }

    const accounts: AccountEntry[] = activeCampaign
      ? (platform === "instagram" ? activeCampaign.instagramAccountsEnriched : activeCampaign.xAccountsEnriched)
      : (platform === "instagram" ? appConfig.instagramAccounts : appConfig.xAccounts).filter(a => a.enabled !== false);
    const keywords = activeCampaign
      ? (platform === "instagram" ? activeCampaign.instagramKeywordsEnriched : activeCampaign.xKeywordsEnriched)
      : (platform === "instagram" ? appConfig.instagramKeywords : appConfig.xKeywords);
    const personaText = platform === "x"
      ? (activeCampaign?.xPersonaText ?? activeCampaign?.personaText ?? undefined)
      : (activeCampaign?.instagramPersonaText ?? activeCampaign?.personaText ?? undefined);

    const bp: BrowserProfile = { browser: localBrowser, profile: localProfiles[platform] ?? null, serverMode: isServerMode, platform };

    const platformFlowKey = platform === "x" ? "xFlow" : "instagramFlow";
    const campaignFlow = (activeCampaign as Record<string, unknown> | null)?.[platformFlowKey] as FlowStep[] | undefined;
    const flowSteps: FlowStep[] = campaignFlow?.length
      ? campaignFlow
      : activeCampaign?.flow?.length
      ? activeCampaign.flow
      : [
          { type: "mentions" as const, count: flow.mentionsCount },
          { type: "scroll" as const, durationSecMin: flow.scrollAfterMentionsSec.min, durationSecMax: flow.scrollAfterMentionsSec.max },
          { type: "account" as const, count: 1 },
          { type: "scroll" as const, durationSecMin: flow.scrollAfterAccountSec.min, durationSecMax: flow.scrollAfterAccountSec.max },
          ...(platform === "x" ? appConfig.xSearchEnabled : appConfig.instagramSearchEnabled)
            ? [
                { type: "keyword" as const, count: 1 },
                { type: "scroll" as const, durationSecMin: flow.scrollAfterKeywordSec.min, durationSecMax: flow.scrollAfterKeywordSec.max },
              ]
            : [],
        ];

    // Build tracked account state for X notification checks during flow
    const xTrackedHandles = platform === "x" ? new Set<string>(
      accounts.map((a: AccountEntry) => a.handle.replace(/^@/, "").toLowerCase()).filter(Boolean)
    ) : null;
    if (platform === "x") {
      log(`[session] X accounts: ${accounts.length}, tracked handles: ${xTrackedHandles?.size ?? 0}`, "x", "notification");
      if (xTrackedHandles?.size) {
        log(`[session] Monitoring: ${[...xTrackedHandles].map(h => "@" + h).join(", ")}`, "x", "notification");
      }
    }

    if (rateLimiter) {
      log(`[session] Rate limit: ${rateLimiter.describe()}`, platform, "session");
      rateLimiter.emitStatus(platform);
    }

    if (idleOnly) {
      log(`[session] Idle-only mode — skipping flow steps, going straight to idle`, platform, "session");
    }

    for (const step of idleOnly ? [] : flowSteps) {
      // Check rate limit before comment-producing steps
      const rateLimited = rateLimiter && !rateLimiter.canComment();
      if (rateLimited && step.type !== "scroll") {
        log(`[session] Rate limit reached (${rateLimiter!.describe()}) — skipping ${step.type}`, platform, "session");
        continue;
      }

      try {
      if (step.type === "scroll") {
        const minSec = step.durationSecMin ?? 60;
        const maxSec = step.durationSecMax ?? Math.max(minSec, minSec + 60);
        const range = { min: minSec, max: maxSec };
        log(`[session] Flow step: scroll ${minSec}–${maxSec}s`, platform, "scroll");

        if (platform === "x" && xTrackedHandles?.size) {
          // X scroll: check notification badge every ~5s during scroll
          const feedUrl = "https://x.com/home";
          page.once("dialog", dialog => dialog.dismiss().catch(() => {}));
          try { await page.goto(feedUrl, { waitUntil: "domcontentloaded" }); await humanPause(1500, 2500); } catch {}
          const totalMs = (Math.floor(Math.random() * (range.max - range.min + 1)) + range.min) * 1000;
          const scrollEnd = Date.now() + totalMs;
          log(`[scroll] Scrolling feed for ~${Math.round(totalMs / 1000)}s with notification checks`, platform, "scroll");
          while (Date.now() < scrollEnd) {
            const scrollAmt = Math.floor(Math.random() * 600) + 300;
            try { await smoothScrollBy(page, scrollAmt); } catch { break; }
            if (Math.random() < 0.12) {
              await sleep(300 + Math.random() * 500);
              await smoothScrollBy(page, -(Math.floor(Math.random() * 180) + 60)).catch(() => {});
            }
            await humanPause(flow.scrollWaitPerPostMs.min, flow.scrollWaitPerPostMs.max);
            if (Math.random() < 0.15) await humanPause(3000, 8000);
            // Check notification badge — only if rate limit allows
            if ((!rateLimiter || rateLimiter.canComment()) && xTrackedHandles?.size) {
              const highlighted = await X.checkNotificationBellHighlighted(page).catch(() => false);
              if (highlighted) {
                const handled = await handleXNotifications(page, xTrackedHandles, accounts, personaText, activeCampaign?._id, bp, rateLimiter);
                if (handled) {
                  page.once("dialog", dialog => dialog.dismiss().catch(() => {}));
                  await page.goto(feedUrl, { waitUntil: "domcontentloaded", timeout: 30000 }).catch(() => {});
                  await humanPause(1500, 2500);
                }
              }
            }
          }
          log(`[scroll] Done scrolling.`, platform, "scroll");
        } else {
          await humanScroll(page, platform, range, flow.scrollWaitPerPostMs);
        }

      } else if (step.type === "mentions") {
        const count = step.count ?? flow.mentionsCount;
        log(`[session] Flow step: mentions (up to ${count})`, platform, "mentions");
        await runMentionReplies(platform, page, appConfig, count, bp, flow, personaText, activeCampaign?._id, rateLimiter);

      } else if (step.type === "account") {
        // X accounts are handled via notification checks — skip here
        if (platform === "x") {
          log(`[session] Skipping X account step — handled via notifications`, platform, "account");
          continue;
        }
        const count = step.count ?? 1;
        log(`[session] Flow step: account comments (${count})`, platform, "account");
        for (let i = 0; i < count; i++) {
          if (rateLimiter && !rateLimiter.canComment()) { log(`[session] Rate limit reached — stopping account comments`, platform, "session"); break; }
          const { newCycle } = await runAccountComment(platform, page, accounts, platformCycles[accountCycleKey], bp, flow, personaText, activeCampaign?._id, rateLimiter);
          platformCycles = { ...platformCycles, [accountCycleKey]: newCycle };
          await updateCycles({ [accountCycleKey]: newCycle });
        }

      } else if (step.type === "keyword") {
        const count = step.count ?? 1;
        log(`[session] Flow step: keyword search (${count})`, platform, "search");
        for (let i = 0; i < count; i++) {
          if (rateLimiter && !rateLimiter.canComment()) { log(`[session] Rate limit reached — stopping keyword search`, platform, "session"); break; }
          const campAny = activeCampaign as Record<string, unknown> | null;
          const srchFilters = {
            minFollowers: (platform === "x"
              ? (campAny?.xMinFollowersForSearch as number | undefined) ?? 100000
              : (campAny?.igMinFollowersForSearch as number | undefined) ?? 0) || undefined,
            maxPostAgeMinutes: platform === "x"
              ? (campAny?.xMaxPostAgeMinutes as number | undefined) ?? 60
              : undefined, // Instagram search doesn't have timestamps
          };
          const { newCycle } = await runKeywordSearch(platform, page, keywords, platformCycles[keywordCycleKey], bp, flow, personaText, activeCampaign?._id, rateLimiter, srchFilters);
          platformCycles = { ...platformCycles, [keywordCycleKey]: newCycle };
          await updateCycles({ [keywordCycleKey]: newCycle });
        }
      }
      } catch (stepErr) {
        if (stepErr instanceof InsufficientBalanceError) throw stepErr;
        const e = toError(stepErr);
        log(`[session] Flow step "${step.type}" failed on ${platform}: ${e.message} — continuing to next step`, platform, "session", "warn");
        await logError(platform, "session", `Flow step "${step.type}" failed: ${e.message}`, undefined, e.stack, await takeScreenshot(page));
      }

      // Between flow steps: check X notifications (only if rate limit allows)
      if (platform === "x" && xTrackedHandles?.size && (!rateLimiter || rateLimiter.canComment())) {
        try {
          const handled = await handleXNotifications(page, xTrackedHandles, accounts, personaText, activeCampaign?._id, bp, rateLimiter);
          if (handled) {
            page.once("dialog", dialog => dialog.dismiss().catch(() => {}));
            await page.goto("https://x.com/home", { waitUntil: "domcontentloaded", timeout: 30000 }).catch(() => {});
            await humanPause(1500, 2500);
          }
        } catch (e) {
          if (e instanceof InsufficientBalanceError) throw e;
          log(`[session] Between-step notification error: ${toError(e).message}`, platform, "notification", "warn");
        }
      }
    }

    // ── Post-flow: idle mode for X, quick engagement for others ──
    if (platform === "x" && idleStopAt && idleStopAt > Date.now() + 60000) {
      await runXIdleMode(page, idleStopAt, appConfig, activeCampaign, bp, flow, rateLimiter);
    } else {
      await runEngagementChecks(platform, page);
    }

    log(`[session] ── ${platform.toUpperCase()} complete ──`, platform, "session");
  } catch (err) {
    if (err instanceof NotLoggedInError) {
      const name = err.platform === "x" ? "X / Twitter" : "Instagram";
      log(`[session] Not logged in to ${name} — alerting user.`, platform as Platform, "auth", "error");
      await logError(platform as Platform, "auth", `Not logged in to ${name}. Please log in and restart the bot.`, undefined, undefined, await takeScreenshot(page));
      console.log(`[BOT_ALERT] You are not logged in to ${name}. Please log in and restart the bot.`);
      throw err; // propagate so the loop in runSession can handle it
    } else if (err instanceof InsufficientBalanceError) {
      throw err;
    } else {
      const e = toError(err);
      log(`[session] Unexpected error on ${platform}: ${e.message}`, platform as Platform, "session", "error");
      await logError(platform as Platform, "session", e.message, undefined, e.stack, await takeScreenshot(page));
    }
  } finally {
    // Save refreshed cookies + localStorage back to DB before closing browser
    if (isServerMode && page) {
      try {
        const freshCookies = await page.cookies() as unknown as Record<string, unknown>[];
        const freshStorage = await page.evaluate(() => {
          const ls: Record<string, string> = {};
          const ss: Record<string, string> = {};
          for (let i = 0; i < window.localStorage.length; i++) {
            const k = window.localStorage.key(i);
            if (k) ls[k] = window.localStorage.getItem(k) ?? "";
          }
          for (let i = 0; i < window.sessionStorage.length; i++) {
            const k = window.sessionStorage.key(i);
            if (k) ss[k] = window.sessionStorage.getItem(k) ?? "";
          }
          return { ls, ss };
        }).catch(() => ({ ls: {} as Record<string, string>, ss: {} as Record<string, string> }));
        if (freshCookies.length) {
          await saveRefreshedCookies(platform as "x" | "instagram", freshCookies, Object.keys(freshStorage.ls).length ? freshStorage.ls : undefined, Object.keys(freshStorage.ss).length ? freshStorage.ss : undefined);
          log(`[session] Saved ${freshCookies.length} cookies + ${Object.keys(freshStorage.ls).length} localStorage + ${Object.keys(freshStorage.ss).length} sessionStorage keys`, platform as Platform, "session");
        }
      } catch { /* ignore */ }
    }
    try { await cleanup(); } catch { /* ignore */ }
    _activeChromePid = null;
    await killProcessTree(chromePid);
  }
}

if (process.argv[1] && (await import("node:url")).pathToFileURL(process.argv[1]).href === import.meta.url) {
  runSession()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error("[session] Error:", err);
      process.exit(1);
    });
}
