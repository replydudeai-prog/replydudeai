import "dotenv/config";
import { BUILT_BACKEND_URL } from "./build-config.js";
import path from "node:path";
import fs from "node:fs/promises";
import { launchBrowser, type PuppeteerConfig } from "./x.js";
import * as Instagram from "./instagram.js";
import * as X from "./x.js";
import { configureStateClient, generateAiComment, fetchAppConfig } from "./state.js";
import { downloadMediaViaGalleryDl } from "./media.js";
import { humanPause } from "./util.js";

const BACKEND_URL = process.env.BACKEND_URL ?? BUILT_BACKEND_URL;

function emit(obj: Record<string, unknown>) {
  process.stdout.write(JSON.stringify(obj) + "\n");
}

function log(msg: string, level = "info") {
  emit({ type: "log", level, message: msg });
}

interface DebugParams {
  source: "account" | "keyword" | "mention";
  platform: "x" | "instagram";
  postUrl: string;
  /** Our account handle (account/mention source) */
  accountHandle?: string;
  accountInstructions?: string[];
  /** Mention source: handle of person who mentioned us */
  notifierHandle?: string;
  /** Keyword source */
  keyword?: string;
  keywordInstructions?: string[];
  token: string;
}

async function main() {
  const rawParams = process.env.XAUTO_DEBUG_PARAMS;
  if (!rawParams) throw new Error("Missing XAUTO_DEBUG_PARAMS");
  const params: DebugParams = JSON.parse(rawParams);

  configureStateClient(BACKEND_URL, params.token);

  // Read local settings for browser/profile config
  const dataPath = process.env.XAUTO_DATA_PATH ?? process.cwd();
  let localProfiles: Record<string, { dir: string; userDataDir: string }> = {};
  const defaultBrowser = (process.platform === "linux" || process.platform === "darwin") ? "chrome" : "opera-gx";
  let localBrowser = defaultBrowser;
  try {
    const raw = await fs.readFile(path.join(dataPath, "local-settings.json"), "utf8");
    const ls = JSON.parse(raw) as { platformProfiles?: typeof localProfiles; browser?: string };
    localProfiles = ls.platformProfiles ?? {};
    localBrowser = ls.browser ?? defaultBrowser;
  } catch { /* no settings file */ }

  const puppeteerConfig: PuppeteerConfig = {
    headless: false,
    browser: localBrowser as PuppeteerConfig["browser"],
    killRunningBrowserOnStart: false,
    slowMoMs: 0,
  };

  const { platform, postUrl, source } = params;
  const profileInfo = localProfiles[platform] ?? null;

  log(`Launching ${localBrowser} for ${platform} (profile: ${profileInfo?.dir ?? "Default"})...`);
  const { page, cleanup } = await launchBrowser(puppeteerConfig, profileInfo);

  try {
    log(`Checking login...`);
    if (platform === "x") await X.ensureLoggedIn(page);
    else await Instagram.ensureLoggedIn(page);
    log(`Logged in ✓`);

    // Get our handle from user config (instagramHandle / xHandle stored in DB)
    let detectedMyHandle = "";
    if (source === "mention") {
      const appConfig = await fetchAppConfig();
      detectedMyHandle = ((platform === "instagram" ? appConfig.instagramHandle : appConfig.xHandle) ?? "").replace(/^@/, "");
      if (!detectedMyHandle) log(`Warning: no handle configured for ${platform} in your settings`, "warn");
      else log(`Our handle: @${detectedMyHandle}`);
    }

    log(`Navigating to ${postUrl} ...`);
    await page.goto(postUrl, { waitUntil: "domcontentloaded" });
    await humanPause(1000, 1800);

    let postText = "";

    if (source === "mention") {
      const myHandle = detectedMyHandle;
      const notifierHandle = params.notifierHandle ?? "";

      log(`Checking if already replied in thread... (DOM real-time check)`);
      if (platform === "x") {
        const mentionId = postUrl.match(/\/status\/(\d+)/)?.[1] ?? "";
        const ctx = await X.getMentionContext(page, myHandle, mentionId);
        if (ctx.alreadyReplied != null) {
          log(`Already replied in this thread — skipping. Found our comment in DOM: "${ctx.alreadyReplied}"`, "warn");
          emit({ type: "result", comment: "", skipped: true });
          return;
        }
        log(`Not yet replied (DOM check) ✓`);
        log(`Source: mention — extracting thread context (my handle: @${myHandle}, notifier: @${notifierHandle})...`);
        postText = ctx.threadText;
        log(`Thread context: "${postText.slice(0, 120)}${postText.length > 120 ? "…" : ""}"`);
      } else {
        const alreadyReplied = await Instagram.hasOurReplyInThread(page, myHandle, notifierHandle);
        if (alreadyReplied != null) {
          log(`Already replied in this thread — skipping. Found our comment in DOM: "${alreadyReplied}"`, "warn");
          emit({ type: "result", comment: "", skipped: true });
          return;
        }
        log(`Not yet replied (DOM check) ✓`);
        log(`Source: mention — extracting thread context (my handle: @${myHandle}, notifier: @${notifierHandle})...`);
        const ctx = await Instagram.getPostContextForMention(page, myHandle, notifierHandle);
        postText = ctx.threadText;
        log(`Thread context: "${postText.slice(0, 120)}${postText.length > 120 ? "…" : ""}"`);
      }

    } else {
      log(`Source: ${source} — extracting post context...`);

      if (platform === "instagram") {
        await page.evaluate(() => {
          document.querySelectorAll<HTMLElement>("span, button").forEach(el => {
            if (el.innerText?.trim() === "more") el.click();
          });
        });
        await humanPause(400, 700);

        postText = await page.evaluate(() => {
          const isMetaLine = (s: string) =>
            !s || s.length < 3 || /^(edited|sponsored|•)$/i.test(s) || /^\d+[smhd]$/.test(s) ||
            /^@?[a-z0-9._]{1,30}$/i.test(s);
          for (const el of Array.from(document.querySelectorAll<HTMLElement>("h1, article span, main span"))) {
            if (el.children.length > 2) continue;
            const raw = el.innerText?.trim() ?? "";
            const meaningful = raw.split("\n").filter(l => !isMetaLine(l.trim())).join("\n").trim();
            if (meaningful.length >= 20 && meaningful.length < 2000) return meaningful;
          }
          return "";
        });
      } else {
        // Wait for X's tweet body to render (React SPA — domcontentloaded fires before content is injected)
        await page.waitForSelector('article [data-testid="tweetText"]', { timeout: 10_000 }).catch(() => {});
        postText = await page.evaluate(() => {
          const article = document.querySelector<HTMLElement>("article");
          if (!article) return "";
          const tweetTextEl = article.querySelector<HTMLElement>('[data-testid="tweetText"]');
          if (tweetTextEl) return tweetTextEl.innerText?.trim() ?? "";
          for (const el of Array.from(article.querySelectorAll<HTMLElement>("span[lang], div[lang]"))) {
            const t = el.innerText?.trim() ?? "";
            if (t.length > 20) return t;
          }
          return "";
        });
      }

      log(`Caption: "${postText.slice(0, 120)}${postText.length > 120 ? "…" : ""}"`);
    }

    log(`Downloading media via yt-dlp...`);
    const mediaDl = await downloadMediaViaGalleryDl(postUrl, localBrowser, profileInfo?.userDataDir, profileInfo?.dir);
    if (mediaDl) log(`Media: ${mediaDl.isVideo ? "video/gif" : "image"} — ${(mediaDl.base64.length * 0.75 / 1024).toFixed(1)} KB`);
    else log(`Media: none (text-only post)`);

    const accountHandle = source === "keyword"
      ? `search:${params.keyword ?? ""}`
      : source === "mention"
        ? detectedMyHandle
        : (params.accountHandle ?? "");
    const accountInstructions = source === "keyword"
      ? (params.keywordInstructions ?? [])
      : (params.accountInstructions ?? []);

    log(`Calling AI (account: ${accountHandle}, instructions: ${accountInstructions.length})...`);
    const comment = await generateAiComment({
      accountHandle,
      accountInstructions,
      postText,
      postUrl,
      platform,
      mediaData: mediaDl ?? undefined,
    });

    log(`Generated: "${comment}"`);
    emit({ type: "result", comment });

  } finally {
    await cleanup().catch(() => {});
  }
}

main().catch(err => {
  emit({ type: "error", message: String((err as Error)?.message ?? err) });
  process.exit(1);
});
