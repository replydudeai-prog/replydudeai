import { type Page } from "puppeteer";
import { humanPause, sleep } from "./util.js";
import { type Post } from "./x.js";

export async function isLoggedIn(page: Page): Promise<boolean> {
  try {
    const url = page.url();
    if (url.includes("/accounts/login") || url.includes("/accounts/signup")) return false;
    const loggedIn = await page.evaluate(() => {
      return (
        !!document.querySelector('a[href="/direct/inbox/"]') ||
        !!document.querySelector('a[href*="instagram.com/direct/inbox"]') ||
        !!document.querySelector('svg[aria-label="Home"]') ||
        !!document.querySelector('a[aria-label="Home"]') ||
        !!document.querySelector('a[href="/"]') ||
        !!document.querySelector('div[role="menu"]') ||
        !!document.querySelector('canvas[data-visualcompletion]')
      );
    });
    return Boolean(loggedIn);
  } catch {
    return false;
  }
}

export async function ensureLoggedIn(page: Page): Promise<void> {
  await page.goto("https://www.instagram.com/", { waitUntil: "domcontentloaded", timeout: 30000 });
  await humanPause(2000, 3000);
  if (await isLoggedIn(page)) return;
  throw new (await import("./x.js")).NotLoggedInError("instagram");
}

async function dismissPopups(page: Page): Promise<void> {
  const dismissSelectors = [
    'button[tabindex="0"][class*="x1i10hfl"]',
    'button::-p-text(Not Now)',
    'button::-p-text(Not now)',
    'button::-p-text(Allow)',
    'button::-p-text(Accept All)',
    'button::-p-text(Only Allow Essential Cookies)',
  ];
  for (const sel of dismissSelectors) {
    try {
      const btn = await page.$(sel);
      if (btn) { await btn.click(); await humanPause(400, 700); }
    } catch { /* ignore */ }
  }
}

/** Scrape follower count from own profile */
export async function getFollowerCount(page: Page, handle: string): Promise<number | null> {
  try {
    await page.goto(`https://www.instagram.com/${handle}/`, { waitUntil: "domcontentloaded", timeout: 15000 });
    await humanPause(2000, 3000);
    const count = await page.evaluate(() => {
      const parseNum = (raw: string): number | null => {
        let num = raw.replace(/,/g, "");
        const suffix = num.slice(-1).toUpperCase();
        if (suffix === "K") return Math.round(parseFloat(num) * 1000);
        if (suffix === "M") return Math.round(parseFloat(num) * 1000000);
        if (suffix === "B") return Math.round(parseFloat(num) * 1000000000);
        const n = parseInt(num, 10);
        return isNaN(n) ? null : n;
      };

      // Method 1: followers link with title attribute (most reliable from your HTML)
      const followerLink = document.querySelector('a[href*="/followers/"]');
      if (followerLink) {
        const titleSpan = followerLink.querySelector('[title]');
        if (titleSpan) {
          const n = parseNum(titleSpan.getAttribute("title") ?? "");
          if (n !== null) return n;
        }
        // Fallback: parse the link text
        const text = followerLink.textContent?.trim() ?? "";
        const match = text.match(/([\d,.]+[KMB]?)\s*follower/i);
        if (match) return parseNum(match[1]);
      }

      // Method 2: meta description
      const meta = document.querySelector<HTMLMetaElement>('meta[name="description"]')?.content ?? "";
      const metaMatch = meta.match(/([\d,.]+[KMB]?)\s*Follower/i);
      if (metaMatch) return parseNum(metaMatch[1]);

      return null;
    });
    return count;
  } catch {
    return null;
  }
}

export class AccountUnavailableError extends Error {
  constructor(public readonly handle: string) {
    super(`Account @${handle} is unavailable`);
    this.name = "AccountUnavailableError";
  }
}

export async function getNewestPostForHandle(page: Page, handle: string, skipIds: string[] = []): Promise<Post | null> {
  await page.goto(`https://www.instagram.com/${handle}/`, { waitUntil: "domcontentloaded", timeout: 30000 });
  await humanPause(1200, 2000);

  // Check if account/page is unavailable
  const unavailable = await page.evaluate(() => {
    const text = document.body?.innerText ?? "";
    return text.includes("this page isn't available") || text.includes("this page is not available") ||
      text.includes("this account is private") || text.includes("No posts yet");
  });
  if (unavailable) {
    throw new AccountUnavailableError(handle);
  }

  await dismissPopups(page);

  await page.mouse.wheel({ deltaY: 300 });
  await humanPause(600, 1000);

  try {
    await page.waitForSelector('a[href*="/p/"], a[href*="/reel/"]', { timeout: 15000 });
  } catch {
    return null;
  }

  // Get all post candidates from the profile grid, noting which are pinned
  const candidates = await page.evaluate((skip: string[]) => {
    const links = Array.from(document.querySelectorAll('a[href*="/p/"], a[href*="/reel/"]'));
    return links.map((link) => {
      const href = link.getAttribute("href");
      const match = href?.match(/\/(p|reel)\/([^/?]+)/);
      if (!match) return null;

      const id = `${match[1]}:${match[2]}`;
      const url = href!.startsWith("http") ? href! : `https://www.instagram.com${href}`;

      // Detect pinned posts: look for pin icon SVG or aria-label within the post container
      const container = link.closest("li") ?? link.parentElement ?? link;
      const allEls = Array.from(container.querySelectorAll("[aria-label], title"));
      const isPinned = allEls.some((el) => {
        const label = (el.getAttribute("aria-label") ?? el.textContent ?? "").toLowerCase();
        return label.includes("pin");
      });

      return { id, url, isPinned, skip: skip.includes(id) };
    }).filter(Boolean);
  }, skipIds);

  // Pick first candidate that is not pinned and not in the skip list
  const candidate = candidates.find((c) => c && !c.isPinned && !c.skip);
  if (!candidate) return null;

  // Navigate to the post page to get the actual caption
  await page.goto(candidate.url, { waitUntil: "domcontentloaded", timeout: 30000 });
  await humanPause(1000, 1800);
  await dismissPopups(page);

  const caption = await page.evaluate(() => {
    // Try multiple selectors for the post caption
    const selectors = [
      "article h1",
      'div[data-testid="post-comment-root"] span',
      "article div > span > span",
      "article div > span",
      "article span",
    ];
    for (const sel of selectors) {
      const els = Array.from(document.querySelectorAll(sel));
      for (const el of els) {
        const text = (el as HTMLElement).innerText?.trim() ?? "";
        // Must be substantial text to be a real caption (not a timestamp or icon label)
        if (text.length >= 15) return text;
      }
    }
    return "";
  });

  console.log(`[instagram] getNewestPostForHandle: ${candidate.url}`);
  return { id: candidate.id, url: candidate.url, text: caption };
}

export async function replyToPost(page: Page, postUrl: string, replyText: string): Promise<void> {
  await page.goto(postUrl, { waitUntil: "domcontentloaded", timeout: 30000 });
  await humanPause(1000, 1800);

  const commentSelectors = [
    'textarea[placeholder*="comment"]',
    'textarea[aria-label*="comment"]',
    'form textarea',
  ];

  let textarea = null;
  for (const sel of commentSelectors) {
    textarea = await page.$(sel);
    if (textarea) break;
  }

  if (!textarea) {
    const commentIcon = await page.$('svg[aria-label="Comment"]');
    if (commentIcon) {
      await commentIcon.click();
      await humanPause(600, 1000);
    }
    for (const sel of commentSelectors) {
      textarea = await page.$(sel);
      if (textarea) break;
    }
  }

  if (!textarea) throw new Error("[instagram] Could not find comment input");

  await textarea.click();
  await humanPause(400, 800);

  for (const ch of replyText) {
    await page.keyboard.type(ch, { delay: Math.floor(20 + Math.random() * 80) });
    if (Math.random() < 0.02) await sleep(250 + Math.random() * 500);
  }

  await humanPause(500, 900);

  const postBtn = await page.$('button[type="submit"]');
  if (postBtn) {
    await postBtn.click();
  } else {
    await page.keyboard.press("Enter");
  }

  await humanPause(1200, 2200);
}

// Extracts post image and relevant comment thread from an already-loaded post page.
// Expands reply threads first so the full conversation is visible.
export async function getPostContextForMention(
  page: Page,
  myHandle: string,
  notifierHandle: string
): Promise<{ threadText: string }> {
  // Expand "more" in captions via evaluate (safe for simple click)
  await page.evaluate(() => {
    document.querySelectorAll<HTMLElement>("span, button").forEach(el => {
      if (el.innerText?.trim() === "more") el.click();
    });
  });
  await humanPause(400, 600);

  // Expand "View all N replies" buttons using Puppeteer element clicks (triggers React events properly)
  for (let pass = 0; pass < 3; pass++) {
    const btns = await page.$$("span, div[role='button'], button");
    let clicked = 0;
    for (const btn of btns) {
      const text = await page.evaluate(el => (el as HTMLElement).innerText?.trim() ?? "", btn);
      if (/view\s+(all\s+)?\d+\s+repl/i.test(text)) {
        await btn.click().catch(() => {});
        await humanPause(400, 600);
        clicked++;
      }
    }
    if (clicked === 0) break;
    await humanPause(600, 900);
  }

  // Wait for post content — try article first, fall back to video or main image
  const foundSelector = await Promise.race([
    page.waitForSelector("article", { timeout: 12000 }).then(() => "article"),
    page.waitForSelector("video", { timeout: 12000 }).then(() => "video"),
    page.waitForSelector('img[src*="cdninstagram"], img[src*="fbcdn"]', { timeout: 12000 }).then(() => "img"),
  ]).catch(() => null);
  console.log(`[instagram] getPostContextForMention: page ready — found selector: ${foundSelector ?? "none (timeout)"}`);

  const myH = myHandle.replace(/^@/, "").toLowerCase();
  const notH = notifierHandle.replace(/^@/, "").toLowerCase();

  const domResult = await page.evaluate((myH: string, notH: string) => {
    // article may not exist for reels — fall back to searching the whole page
    const article = document.querySelector<HTMLElement>("article") ?? document.querySelector<HTMLElement>("main") ?? document.body;

    const isMetaLine = (s: string) =>
      !s || s.length < 3 || /^(edited|sponsored|•)$/i.test(s) || /^\d+[smhd]$/.test(s) ||
      /^@?[a-z0-9._]{1,30}$/i.test(s);

    // Identify post author from the first profile-pic img alt.
    let postAuthorHandle = "";
    const firstProfilePic = article.querySelector<HTMLImageElement>('img[alt*="profile picture"]');
    if (firstProfilePic) {
      const m = (firstProfilePic.alt ?? "").match(/^(.+?)'s profile picture/);
      if (m) postAuthorHandle = m[1].trim().toLowerCase();
    }

    // Extract caption directly from the post author's block — independent of Reply buttons.
    // The caption block is the first author link for postAuthorHandle that is NOT inside a <ul>
    // (nested replies are inside <ul>; the caption/post description is top-level).
    let caption = "";
    if (postAuthorHandle) {
      const isAuthorLink = (a: HTMLAnchorElement, h: string) => {
        const href = (a.getAttribute("href") ?? "").replace(/\/+$/, "").slice(1).toLowerCase();
        return href === h && !(a.textContent ?? "").trim().startsWith("@");
      };
      const captionAuthorLink =
        Array.from(article.querySelectorAll<HTMLAnchorElement>("a[href]"))
          .find(a => isAuthorLink(a, postAuthorHandle) && !a.closest("ul"));
      if (captionAuthorLink) {
        let el: Element | null = captionAuthorLink.parentElement;
        while (el && el !== article) {
          const innerText = (el as HTMLElement).innerText?.trim() ?? "";
          // Keep searching upward until we find a block that has caption text but isn't the whole article
          const lines = innerText.split("\n").map(l => l.trim())
            .filter(l => l.length >= 3 && !isMetaLine(l) && !/^reply$/i.test(l));
          if (lines.length >= 1 && innerText.length < 1500) {
            caption = lines[0];
            break;
          }
          el = el.parentElement;
        }
      }
    }

    // Collect all comment containers via "Reply" button markers.
    // These are actual comments/replies — the caption block may not have a Reply button.
    interface CommentEntry { handle: string; text: string; el: Element }
    const allEntries: CommentEntry[] = [];
    const seen = new Set<string>();

    const replyMarkers = Array.from(document.querySelectorAll<HTMLElement>("span, button"))
      .filter(el => /^reply$/i.test(el.innerText?.trim() ?? ""));

    for (const rm of replyMarkers) {
      let container: Element | null = rm.parentElement;
      let handle: string | null = null;
      for (let i = 0; i < 8; i++) {
        if (!container) break;
        const authorLink = Array.from(container.querySelectorAll<HTMLAnchorElement>("a[href]")).find(a => {
          const href = (a.getAttribute("href") ?? "").replace(/\/+$/, "");
          return /^\/[a-zA-Z0-9._]{2,30}$/.test(href) &&
            !["explore", "accounts", "stories", "direct"].some(k => href.includes(k));
        });
        if (authorLink) {
          handle = (authorLink.getAttribute("href") ?? "").replace(/\/+$/, "").slice(1).toLowerCase();
          break;
        }
        container = container.parentElement;
      }
      if (!handle || !container) continue;

      const containerText = (container as HTMLElement).innerText?.trim() ?? "";
      const commentLine = containerText.split("\n")
        .map(l => l.trim())
        .find(l => l.length >= 3 && !isMetaLine(l) && !/^reply$/i.test(l));
      const key = `${handle}:${commentLine}`;
      if (commentLine && !seen.has(key)) {
        seen.add(key);
        allEntries.push({ handle, text: commentLine, el: container });
      }
    }

    // NCA (Nearest Common Ancestor) thread detection on remaining entries.
    // Prefer notifier entries that are inside a <ul> (nested reply) — those are the actual mentions.
    const mentionEntry =
      allEntries.find(e => e.handle === notH && !!e.el.closest("ul")) ??
      allEntries.find(e => e.handle === notH);
    const myEntries = allEntries.filter(e => e.handle === myH);

    let threadLines: string[];

    if (mentionEntry && myEntries.length > 0) {
      let threadContainer: Element | null = null;
      let ancestor: Element | null = mentionEntry.el.parentElement;
      while (ancestor) {
        if (myEntries.some(me => ancestor!.contains(me.el))) {
          threadContainer = ancestor;
          break;
        }
        ancestor = ancestor.parentElement;
      }

      threadLines = threadContainer
        ? allEntries.filter(e => threadContainer!.contains(e.el)).map(e => `${e.handle}: ${e.text}`)
        : allEntries.map(e => `${e.handle}: ${e.text}`);
    } else {
      threadLines = allEntries.map(e => `${e.handle}: ${e.text}`);
    }

    const parts = [
      caption ? `Caption: ${caption}` : null,
      threadLines.length ? `Comment thread:\n${threadLines.join("\n")}` : null,
    ].filter(Boolean);
    return { threadText: parts.join("\n") };
  }, myH, notH) as { threadText: string };

  console.log(`[instagram] getPostContextForMention: threadText="${domResult.threadText.slice(0, 80)}"`);
  return { threadText: domResult.threadText };
}

// Replies to a specific person's comment on a post (for mention/reply notifications).
// Expands reply threads, finds the notifier's comment, and clicks Reply under it.
// Falls back to top-level comment if the specific comment can't be found.
export async function replyToMention(
  page: Page,
  postUrl: string,
  replyText: string,
  notifierHandle: string
): Promise<void> {
  await page.goto(postUrl, { waitUntil: "domcontentloaded", timeout: 30000 });
  await humanPause(1200, 2000);

  // Expand any collapsed reply threads ("View all N replies")
  const expanded = await page.evaluate(() => {
    const candidates = Array.from(document.querySelectorAll<HTMLElement>("span, button, div[role='button']"));
    let clicked = 0;
    for (const el of candidates) {
      const t = el.innerText?.trim().toLowerCase() ?? "";
      if (/view\s+(all\s+)?\d+\s+repl/i.test(t) || /\d+\s+repl/i.test(t)) {
        el.click();
        clicked++;
      }
    }
    return clicked;
  });

  if (expanded > 0) await humanPause(1200, 1800);

  // Find the notifier's comment and click Reply on it
  const replyClicked = await page.evaluate((handle) => {
    const authorLinks = Array.from(
      document.querySelectorAll<HTMLAnchorElement>(`a[href="/${handle}/"], a[href="/${handle}"]`)
    );
    for (const link of authorLinks) {
      // Walk up to the comment container
      let container: Element | null = link;
      for (let i = 0; i < 8; i++) {
        container = container?.parentElement ?? null;
        if (!container) break;
        // Look for a Reply button/span in this container
        const btns = Array.from(container.querySelectorAll<HTMLElement>("button, [role='button'], span"));
        for (const btn of btns) {
          if (/^reply$/i.test(btn.innerText?.trim() ?? "")) {
            btn.click();
            return true;
          }
        }
      }
    }
    return false;
  }, notifierHandle);

  if (!replyClicked) {
    throw new Error(`[instagram] Could not find comment reply button for @${notifierHandle}`);
  }

  await humanPause(600, 1000);

  // Textarea should now be focused/active with @notifierHandle pre-filled
  const textarea = await page.$('textarea[placeholder*="comment"], textarea[aria-label*="comment"], form textarea');
  if (!textarea) throw new Error("[instagram] Could not find reply textarea after clicking Reply");

  await textarea.click();
  await humanPause(300, 500);

  // Clear any pre-filled text (Instagram adds @handle automatically), then type our reply
  await page.keyboard.down("Control");
  await page.keyboard.press("a");
  await page.keyboard.up("Control");
  await page.keyboard.press("Backspace");
  await humanPause(200, 400);

  // Include @notifierHandle so it stays in the reply thread
  const fullReply = `@${notifierHandle} ${replyText}`;
  for (const ch of fullReply) {
    await page.keyboard.type(ch, { delay: Math.floor(20 + Math.random() * 80) });
    if (Math.random() < 0.02) await sleep(250 + Math.random() * 500);
  }

  await humanPause(500, 900);

  const postBtn = await page.$('button[type="submit"]');
  if (postBtn) await postBtn.click();
  else await page.keyboard.press("Enter");

  await humanPause(1200, 2200);
}

const extractHandleFromPageFn = () => {
  const selectors = ['a[aria-label="Profile"]', 'a[role="link"][tabindex="0"][href^="/"][href$="/"]'];
  for (const sel of selectors) {
    const el = document.querySelector<HTMLAnchorElement>(sel);
    const href = el?.getAttribute("href") ?? "";
    const match = href.match(/^\/([^/?]+)\/?$/);
    if (match?.[1] && !match[1].includes(".")) return match[1];
  }
  const navLinks = Array.from(document.querySelectorAll<HTMLAnchorElement>("nav a[href], [role='navigation'] a[href]"));
  for (const a of navLinks) {
    const href = a.getAttribute("href") ?? "";
    const match = href.match(/^\/([a-zA-Z0-9._]{2,30})\/?$/);
    if (match?.[1]) return match[1];
  }
  return null;
};

export async function getMyHandle(page: Page): Promise<string | null> {
  const handle = await page.evaluate(extractHandleFromPageFn) as string | null;
  if (handle) return handle;

  try {
    await page.waitForSelector('a[aria-label="Profile"], nav a[href^="/"]', { timeout: 5000 });
  } catch { /* continue anyway */ }

  const handle2 = await page.evaluate(extractHandleFromPageFn) as string | null;
  if (handle2) return handle2;

  await page.goto("https://www.instagram.com/", { waitUntil: "networkidle2", timeout: 30000 });
  await humanPause(1000, 1500);
  return page.evaluate(extractHandleFromPageFn) as Promise<string | null>;
}

// Checks the currently loaded Instagram post page for our reply in the specific thread
// where notifierHandle mentioned us. Returns our comment text if found, null otherwise.
// When notifierHandle is given: only looks inside the <ul> containing the notifier's comment,
// so we don't false-positive on our own top-level comments that triggered the mention.
export async function hasOurReplyInThread(
  page: Page,
  myHandle: string,
  notifierHandle?: string,
): Promise<string | null> {
  const handle = myHandle.replace(/^@/, "").toLowerCase();
  const notH = notifierHandle?.replace(/^@/, "").toLowerCase() ?? "";

  return page.evaluate((handle, notH) => {
    // Author link: href matches handle, text doesn't start with "@"
    const isAuthorLink = (a: HTMLAnchorElement, h: string) => {
      const href = a.getAttribute("href")?.toLowerCase().replace(/\//g, "") ?? "";
      if (href !== h) return false;
      return !(a.textContent ?? "").trim().startsWith("@");
    };

    const commentTextOf = (authorAnchor: HTMLAnchorElement): string => {
      let el: Element | null = authorAnchor.parentElement;
      while (el) {
        const text = (el as HTMLElement).innerText?.trim() ?? "";
        if (text.length > 10 && text.length < 500) return text.slice(0, 120);
        el = el.parentElement;
      }
      return "[our reply found, no text extracted]";
    };

    if (notH) {
      // Find the notifier's author link(s), then check if we replied in the same <ul>
      const allAnchors = Array.from(document.querySelectorAll<HTMLAnchorElement>("a[href]"));
      for (const a of allAnchors) {
        if (!isAuthorLink(a, notH)) continue;
        // The notifier's comment may be inside a <ul> (nested reply thread)
        const parentUl = a.closest("ul");
        if (!parentUl) continue;
        // Look for our author link anywhere in that same <ul>
        const ourLink = Array.from(parentUl.querySelectorAll<HTMLAnchorElement>("a[href]"))
          .find(la => isAuthorLink(la, handle));
        if (ourLink) return commentTextOf(ourLink);
      }
      return null;
    }

    // Fallback (no notifier): any author link matching us on the page
    const allAnchors = Array.from(document.querySelectorAll<HTMLAnchorElement>("a[href]"));
    const match = allAnchors.find(a => isAuthorLink(a, handle));
    if (!match) return null;
    return commentTextOf(match);
  }, handle, notH);
}

// Returns reply notifications from Instagram's activity feed.
// Each item's id is the comment_id from the notification URL (stable dedup key).
export async function getNotificationReplies(page: Page): Promise<Post[]> {
  await page.goto("https://www.instagram.com/accounts/activity", { waitUntil: "networkidle2", timeout: 30000 });
  await humanPause(1500, 2500);
  await dismissPopups(page);

  // Wait for the React app to render notification content — any anchor pointing to a post
  try {
    await page.waitForSelector('a[href*="/p/"], a[href*="/reel/"]', { timeout: 15000 });
  } catch {
    console.log("[instagram] [notifications] No post links found on activity page.");
    return [];
  }

  await page.mouse.wheel({ deltaY: 400 });
  await humanPause(600, 1000);

  // Expand any truncated notification texts ("more" buttons)
  await page.evaluate(() => {
    document.querySelectorAll<HTMLElement>("span, button").forEach((el) => {
      if (el.innerText?.trim() === "more") el.click();
    });
  });
  await humanPause(400, 700);

  const { results, debug } = await page.evaluate(() => {
    const out: { id: string; url: string; text: string; notifierHandle: string | null }[] = [];
    const seen = new Set<string>();
    const dbg: { href: string; snippet: string }[] = [];

    const allLinks = Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href*="/p/"], a[href*="/reel/"]'));

    for (const link of allLinks) {
      const href = link.getAttribute("href") ?? "";
      const postMatch = href.match(/\/(p|reel)\/([^/?#]+)/);
      if (!postMatch) continue;

      // Walk up to find a notification row container — try several levels
      let container: Element | null = link;
      for (let i = 0; i < 6; i++) {
        container = container?.parentElement ?? null;
        if (!container) break;
        const tag = container.tagName?.toLowerCase();
        if (tag === "li" || tag === "article") break;
        if ((container as HTMLElement).offsetWidth > 300) break;
      }

      const contextText = (container as HTMLElement | null)?.innerText?.toLowerCase() ?? "";
      const snippet = contextText.slice(0, 80).replace(/\n/g, " ");
      dbg.push({ href, snippet });

      // Only want direct mentions and replies — skip likes, tags, generic comments on our posts
      if (!contextText.includes("mentioned you") && !contextText.includes("replied to your")) continue;

      const commentIdMatch = href.match(/[?&]comment_id=(\d+)/);
      const notifierMatch = contextText.match(/^([a-z0-9._]+)/);

      // Extract the actual comment text (after the first ":") for a content-based ID.
      // This means each unique comment gets its own ID — same person replying again = new ID.
      const colonIdx = contextText.indexOf(":");
      const commentContent = colonIdx >= 0 ? contextText.slice(colonIdx + 1).trim() : "";
      // Strip trailing timestamp like "2h", "11h", "3d" and normalize
      const contentSnippet = commentContent.replace(/\s+\d+[smhd]\s*$/, "").slice(0, 40)
        .trim().replace(/\s+/g, "_").replace(/[^a-z0-9_@]/g, "");

      const id = commentIdMatch?.[1] ?? `${postMatch[2]}:${notifierMatch?.[1] ?? "unknown"}:${contentSnippet || "x"}`;

      if (seen.has(id)) continue;
      seen.add(id);

      const postUrl = `https://www.instagram.com/${postMatch[1]}/${postMatch[2]}/`;
      const text = (container as HTMLElement | null)?.innerText?.trim() ?? "";
      out.push({ id, url: postUrl, text, notifierHandle: notifierMatch?.[1] ?? null });

      if (out.length >= 5) break;
    }

    return { results: out, debug: dbg };
  });

  console.log(`[instagram] [notifications] Found ${debug.length} post link(s) on activity page.`);
  for (const d of debug.slice(0, 10)) {
    console.log(`[instagram] [notifications]   href="${d.href}" snippet="${d.snippet}"`);
  }

  return results;
}

export async function searchPosts(page: Page, query: string, { maxResults = 20 } = {}): Promise<Post[]> {
  const tag = query.trim().split(/\s+/)[0].replace(/^#/, "");
  const url = `https://www.instagram.com/explore/tags/${encodeURIComponent(tag)}/`;
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });
  await humanPause(1200, 2000);

  await dismissPopups(page);

  await page.mouse.wheel({ deltaY: 600 });
  await humanPause(600, 1000);

  try {
    await page.waitForSelector('a[href*="/p/"], a[href*="/reel/"]', { timeout: 15000 });
  } catch {
    console.log(`[instagram] [search] No posts found for tag "${tag}" (selector timeout)`);
    return [];
  }

  const posts = await page.evaluate((limit: number) => {
    const links = Array.from(document.querySelectorAll('a[href*="/p/"], a[href*="/reel/"]')).slice(0, limit);
    return links.map((link) => {
      const href = link.getAttribute("href");
      const match = href?.match(/\/(p|reel)\/([^/?]+)/);
      if (!match) return null;
      const id = `${match[1]}:${match[2]}`;
      const url = href!.startsWith("http") ? href! : `https://www.instagram.com${href}`;
      const img = link.querySelector("img");
      return { id, url, text: img?.getAttribute("alt") ?? "", datetime: null };
    }).filter(Boolean);
  }, maxResults);

  return Array.isArray(posts) ? (posts as Post[]) : [];
}

export interface PostEngagement {
  commentFound: boolean;
  commentLikes: number;
  commentReposts: number;
  commentReplies: number;
  commentViews: number;
}

// Navigate to a post URL and scrape engagement stats.
// Instagram's like count is often hidden — we do best-effort scraping.
// Uses the same "Reply" button marker approach as replyToMention to reliably find comments.
export async function getPostEngagement(page: Page, postUrl: string, commentText: string, _commentUrl?: string): Promise<PostEngagement> {
  await page.goto(postUrl, { waitUntil: "domcontentloaded", timeout: 30000 });
  await page.waitForSelector("article", { timeout: 20000 }).catch(() => {});
  await humanPause(2000, 3000);

  // Click "View all X comments" link if present
  await page.evaluate(() => {
    const els = Array.from(document.querySelectorAll<HTMLElement>("a, button, span, div[role='button']"));
    for (const el of els) {
      const t = el.textContent?.trim()?.toLowerCase() ?? "";
      if ((t.includes("view all") || t.includes("view more")) && t.includes("comment")) {
        el.click();
        break;
      }
    }
  });
  await humanPause(2000, 3000);

  // Scroll comment area to load more (don't expand reply threads — we read "View all N replies" text)
  for (let i = 0; i < 3; i++) {
    await page.evaluate(() => {
      const scrollable = document.querySelector("ul")?.closest("div[style*='overflow']")
        ?? document.querySelector("article")?.parentElement
        ?? document.scrollingElement ?? document.body;
      scrollable.scrollTop = scrollable.scrollHeight;
    });
    await humanPause(1000, 1500);
  }

  // Find our comment using the same "Reply" button marker approach as replyToMention
  const result = await page.evaluate((needle) => {
    function parseCount(text: string): number {
      const s = (text ?? "").replace(/,/g, "").trim();
      if (!s) return 0;
      const m = s.match(/([\d.]+)\s*([KMB]?)/i);
      if (!m) return 0;
      const n = parseFloat(m[1]);
      const mul = { k: 1e3, m: 1e6, b: 1e9 }[(m[2] ?? "").toLowerCase()] ?? 1;
      return Math.round(n * mul);
    }

    let commentFound = false;
    let commentLikes = 0;
    let commentReplies = 0;

    if (!needle) return { commentFound, commentLikes, commentReposts: 0, commentReplies, commentViews: 0 };

    // Find all comment containers via "Reply" button markers (same as mention code)
    const replyMarkers = Array.from(document.querySelectorAll<HTMLElement>("span, button"))
      .filter(el => /^reply$/i.test(el.innerText?.trim() ?? ""));

    for (const rm of replyMarkers) {
      // Walk up to find the comment container with author link and our text
      let container: Element | null = rm.parentElement;
      for (let depth = 0; depth < 10; depth++) {
        if (!container) break;
        const authorLink = Array.from(container.querySelectorAll<HTMLAnchorElement>("a[href]")).find(a => {
          const href = (a.getAttribute("href") ?? "").replace(/\/+$/, "");
          return /^\/[a-zA-Z0-9._]{2,30}$/.test(href) &&
            !["explore", "accounts", "stories", "direct"].some(k => href.includes(k));
        });
        if (authorLink) {
          const containerText = (container as HTMLElement).innerText?.trim()?.toLowerCase() ?? "";
          if (containerText.includes(needle)) {
            commentFound = true;

            // "1 like" and "Reply" are sibling div[role="button"] inside the same row
            // Walk from Reply button to its parent row and check sibling children
            const replyBtn = rm.closest("[role='button']");
            const actionRow = replyBtn?.parentElement;
            if (actionRow) {
              for (const child of Array.from(actionRow.children)) {
                const t = (child as HTMLElement).innerText?.trim() ?? "";
                const lm = t.match(/^([\d,]+\s*[KMB]?)\s+like/i);
                if (lm) { commentLikes = parseCount(lm[1]); break; }
              }
            }

            // "View all N replies" appears after our Reply button in DOM order
            // Use TreeWalker to get ALL elements in document order, find Reply, then scan forward
            const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
            let foundReply = false;
            let scanned = 0;
            const replyBtnEl = rm.closest("[role='button']") ?? rm;
            while (walker.nextNode()) {
              const node = walker.currentNode as HTMLElement;
              if (!foundReply) {
                if (node === replyBtnEl || node === rm) foundReply = true;
                continue;
              }
              scanned++;
              if (scanned > 50) break;
              const t = node.innerText?.trim() ?? "";
              if (!t || t.length > 60) continue;
              // Skip elements with children (we want leaf text)
              if (node.children.length > 2) continue;

              // "View all N replies" (collapsed) — grab the count directly
              // Must contain "view" to avoid matching page-level counts
              const rMatch = t.match(/view\s+(?:all\s+)?(\d+)\s+repl(?:ies|y)/i);
              if (rMatch) {
                const n = parseInt(rMatch[1], 10);
                if (n > 0 && n < 500) { commentReplies = n; break; }
              }
              // Stop at "Hide all replies" or next "Reply" button — don't click anything
              if (/hide\s+.*repl/i.test(t)) break;
              if (/^reply$/i.test(t) && scanned > 5) break;
            }
          }
          break;
        }
        container = container.parentElement;
      }
      if (commentFound) break;
    }

    return { commentFound, commentLikes, commentReposts: 0, commentReplies, commentViews: 0 };
  }, commentText.trim().toLowerCase().slice(0, 50));

  return result;
}
