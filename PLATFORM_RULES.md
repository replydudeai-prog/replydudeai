# Platform Integration Rules

Rules every platform module must follow. Adding a new platform (e.g. LinkedIn)?
Implement all of the below exactly as X and Instagram do.

---

## Session flow

Every platform runs the **same six steps** in order, once per session.
`session.ts` drives this — the platform module just supplies the right functions.

```
1. Mentions       → reply to unread mentions/notifications (capped at mentionsCount)
2. Scroll         → browse the feed naturally (scrollAfterMentionsSec)
3. Account reply  → comment on the newest post from one account in the cycle
4. Scroll         → browse the feed naturally (scrollAfterAccountSec)
5. Keyword search → find and comment on posts matching one keyword from the cycle
6. Scroll         → browse the feed naturally (scrollAfterKeywordSec)
```

If multiple platforms are enabled (X + Instagram), the full six steps run for each
platform in sequence — X first, then Instagram — each in its own browser session.

### Cycle behaviour

Accounts and keywords each have their own cycle list. Within a session only **one**
account and **one** keyword are processed (the next uncompleted item in each cycle).
Once all items in a cycle are done the cycle resets and starts again from the top.
An item counts as "done" whether we successfully commented or found it already commented.

### Scroll behaviour

Scrolls are randomised within the configured min/max range. The bot pauses between
scrolls, occasionally scrolls back up a little, and takes random longer breaks —
mimicking natural human reading behaviour. Scroll happens after every phase regardless
of whether that phase did any work.

---

## 1. Required exports

Every platform file (`src/<platform>.ts`) must export:

| Function | Signature | Purpose |
|---|---|---|
| `isLoggedIn` | `(page) → Promise<boolean>` | Check auth state without navigating away |
| `ensureLoggedIn` | `(page) → Promise<void>` | Throw `NotLoggedInError` if not authenticated |
| `getMyHandle` | `(page) → Promise<string \| null>` | Return the logged-in user's handle |
| `getNewestPostForHandle` | `(page, handle) → Promise<Post \| null>` | Fetch the most recent commentable post |
| `replyToPost` | `(page, postUrl, text) → Promise<void>` | Post a reply to a given post URL |
| `getMentionReplies` / `getNotificationReplies` | `(page) → Promise<Post[]>` | Fetch unread mentions/notifications |
| `getPostContextForMention` | `(page, myHandle, notifierHandle) → Promise<ctx>` | Full context for replying to a mention |
| `searchPosts` | `(page, query, opts?) → Promise<Post[]>` | Live keyword search results |

All functions must throw on hard failures (login lost, page crash) so the caller can catch and log via `toError()`.

---

## 2. The Post type

Every post object returned must match:

```ts
interface Post {
  id: string;           // stable unique ID for dedup tracking
  url: string;          // full post URL
  text: string;         // caption / post text
  datetime?: string | null;
  mediaUrl?: string | null;   // image CDN URL if detected; null otherwise
  isVideo?: boolean;          // always false from scraper — backend handles video via yt-dlp
  notifierHandle?: string | null; // for mentions: who mentioned us
}
```

---

## 3. Media detection — scraper only detects images

**The scraper's only job is to find static image URLs.**
Video and GIF detection is handled entirely by the backend (yt-dlp).

- If the post has an image: set `mediaUrl` to the CDN URL, `isVideo: false`
- If the post has no image (text-only, video, or GIF): set `mediaUrl: null`, `isVideo: false`
- Never set `isVideo: true` from the scraper — the backend does that after yt-dlp runs

The backend will automatically try yt-dlp when `mediaUrl` is null and the post URL is an X/Twitter URL.
For other platforms, media can still be passed as `mediaUrl` if the scraper can reliably get it.

---

## 4. Never pass URLs to AI

**Never send a raw media URL to Claude, OpenAI, or Gemini.**
All three reject or error on CDN/social media URLs (robots.txt, auth, etc.).

The backend (`backend/src/lib/ai.ts`) handles this — it downloads the media and sends base64.
The scraper just needs to return the URL; the AI layer handles conversion.

---

## 5. Mention reply instructions

When replying to a mention, always resolve the correct instructions — never reply with empty instructions.
The logic is: trace back to the original post author and match them against the configured accounts.

**X:**
- `getThreadContext` returns `firstAuthor` — the author of the first article in the thread (the original post)
- Look up `firstAuthor` in `appConfig.xAccounts`
- If matched → use that account's `instructions`
- If no match → use `appConfig.searchInstructions` (the mention came via keyword search)

**Instagram:**
- `candidate.notifierHandle` is the original poster (the person who mentioned us)
- Look up `notifierHandle` in `appConfig.instagramAccounts`
- If matched → use that account's `instructions`
- If no match → use `appConfig.searchInstructions`

Any new platform must follow the same pattern — never pass `accountInstructions: []` for mentions.

---

## 6. Mention reply dedup check — scope it correctly

When checking if we already replied to a mention, the check must be scoped to replies
**after** the mention tweet — not the whole thread. Our original comment on the post
often appears as a parent in the thread view and must not count as a reply to the mention.

For X this is done via `hasOurReplyInThread(page, myHandle, mentionStatusId)` which
finds the mention article by status ID and only scans articles below it.

For Instagram the equivalent is checking the last line of `threadText` — if it starts
with our handle, we spoke last (already replied). Otherwise, proceed.

Any new platform must follow the same scoped check — not a whole-thread scan.

---

## 7. Error handling

All catch blocks must use `toError(e)` (defined in `session.ts`) to normalise any thrown
value to a proper `Error` with a `.stack`. Then call `logError` with both `message`
and `stack`. Never swallow errors silently in mention/account/search loops — log them
and `continue` to the next item.

---

## 8. Comment dedup tracking

Before posting any reply, check:

```ts
await hasCommentedGlobal(`<platform>:<postId>`)  // already commented on this post ever
await canCommentToday(stateKey)                   // daily limit not hit
```

After posting:

```ts
await recordCommentGlobal(`<platform>:<postId>`)
await recordComment(stateKey)
```

For mentions use `hasReplied` / `recordReplied` instead (separate tracking table).

### skipIds — pre-filtering at scrape time

`getNewestPostForHandle` should accept a `skipIds: string[]` parameter and filter out
already-commented post IDs **before** navigating to any post page. This avoids wasting
a page load just to discover the post was already done.

Instagram implements this: it reads all posts from the profile grid and picks the first
one that is not pinned and not in `skipIds`. This means it can find the next uncommented
post in one pass even if the newest post was already handled.

X currently fetches only the single newest post and lets `hasCommentedGlobal` catch
duplicates post-fetch. This is acceptable because X timelines are strictly chronological
and we always target the newest post. If a new platform has a grid/feed layout similar
to Instagram (non-chronological or with pinned posts), implement `skipIds` the same way.

---

## 9. Cycle tracking

Accounts run in cycles — an account is "done" for this cycle once we comment or
confirm we already commented on their latest post. Mark it done in **both** cases:

```ts
if (alreadyCommented) { markDoneInCycle(handle); continue; }
// ... post reply ...
markDoneInCycle(handle);
```

Never skip an account silently without marking it done when appropriate.

---

## 10. Logging

Use the `log()` helper for all messages — it writes to console and persists to DB:

```ts
log(`[account] @${handle}: message`, platform, "account")
log(`[search] ...`, platform, "search")
log(`[mentions] ...`, platform, "mentions")
```

Platform must be the string key used throughout (`"x"`, `"instagram"`, etc.).
Context must be one of: `"account"`, `"search"`, `"mentions"`, `"scroll"`, `"session"`, `"ai"`.
