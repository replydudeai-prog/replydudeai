# Reply Guy

AI-powered social media comment bot. Monitors accounts on X, Instagram, and Reddit, then posts AI-generated replies to their newest posts on a schedule.

## What it does

- **Account following** — tracks a list of handles and replies to each account's newest post per session.
- **Keyword search** — searches for posts matching configured keywords and replies to matching results.
- **AI-generated replies** — uses Claude (Anthropic) or OpenAI to write natural, per-account-instruction-guided comments.
- **Fallback messages** — if no API key is configured, picks a random pre-written reply instead.
- **Human-like behavior** — randomized typing delays, scrolling, and pauses to avoid bot detection.
- **Duplicate prevention** — tracks commented post IDs in `state.json` to avoid replying twice.
- **Daily limits** — enforces a per-account comment cap (resets at midnight).
- **Persistent browser session** — reuses the same browser profile so login survives across runs.
- **Scheduler** — spawns a fresh Puppeteer child process each session, then sleeps a random interval before the next one (prevents memory leaks from long-running Chrome).

## Platforms

| Platform  | Account comments | Keyword search |
|-----------|-----------------|----------------|
| X (Twitter) | ✅ | ✅ |
| Instagram | ✅ | ✅ (hashtag-based) |
| Reddit | ✅ (r/ or u/) | ✅ |

## Project layout

```
src/
  main.js       — scheduler (spawns session child processes in a loop)
  session.js    — single bot session (login → comment → exit)
  config.js     — config loading + Zod schema validation
  state.js      — state persistence (commented post IDs, daily counts)
  ai.js         — Anthropic / OpenAI comment generation
  x.js          — X/Twitter Puppeteer automation
  instagram.js  — Instagram Puppeteer automation
  reddit.js     — Reddit Puppeteer automation
  util.js       — sleep, random delays, text helpers
app/
  main.js           — Electron main process (GUI shell)
  preload.cjs       — Electron context bridge (IPC API exposed to renderer)
  bot-worker.mjs    — entry point for the bot child process launched by the GUI
  renderer/
    index.html      — GUI layout
    renderer.js     — GUI logic (config editor, start/stop, live logs)
    styles.css      — dark-themed styles
scripts/
  clean-dist.js              — removes dist/ before builds
  copy-installer-to-root.js  — copies the Windows .exe installer to the project root
config.example.json          — example config (Windows defaults)
config.linux.example.json    — example config (Linux defaults)
state.example.json           — empty state template
```

## Getting started

### 1. Install dependencies

```bash
npm install
```

### 2. Create config

```bash
cp config.linux.example.json config.json   # Linux
cp config.example.json config.json         # Windows / macOS
```

Edit `config.json`:
- Set `accounts` (handles + per-account reply instructions)
- Set `ai.api_key` (or export `ANTHROPIC_API_KEY` / `OPENAI_API_KEY`)
- Enable the platforms you want under `platforms`

### 3. Create state file

```bash
cp state.example.json state.json
```

### 4. Run

```bash
npm start          # continuous scheduler (recommended)
npm run session    # single session (useful for testing)
npm run gui        # desktop GUI (Electron)
```

## Configuration reference

```json
{
  "platforms": {
    "x": true,
    "instagram": false,
    "reddit": false
  },
  "accounts": [
    {
      "handle": "someAccount",
      "enabled": true,
      "instructions": [
        "Keep it short and witty.",
        "No hashtags."
      ]
    }
  ],
  "search": {
    "enabled": false,
    "keywords": [{ "term": "steam deck", "enabled": true }],
    "only_within_lookback": true,
    "lookback_hours": 24,
    "query_mode": "any",
    "instructions": ["Keep it relevant and short."],
    "max_comments_per_session": 5
  },
  "timing": {
    "comment_interval_seconds": { "min": 3600, "max": 18000 }
  },
  "ai": {
    "provider": "anthropic",
    "api_key": "YOUR_KEY",
    "model": "claude-sonnet-4-5",
    "temperature": 0.8,
    "max_output_tokens": 120,
    "fallback_messages": ["Love this.", "Great point."]
  },
  "behavior": {
    "comment_on_only_new_posts": true,
    "max_comments_per_account_per_day": 10
  },
  "puppeteer": {
    "headless": false,
    "browser": "chrome",
    "useDefaultBrowserProfile": true,
    "executablePath": "",
    "userDataDir": "",
    "profileDirectory": "Default",
    "killRunningBrowserOnStart": false,
    "slowMoMs": 0
  }
}
```

### Timing

`comment_interval_seconds` is in **seconds**. For a 1–5 hour interval: `min: 3600, max: 18000`.

### AI provider

- `"anthropic"` — uses Claude. Reads `ANTHROPIC_API_KEY` if `api_key` is not set in config.
- `"openai"` — uses OpenAI chat completions. Reads `OPENAI_API_KEY`.

If neither an API key nor `fallback_messages` are provided, the bot throws on startup.

### Browser

| `browser` value | Description |
|----------------|-------------|
| `"bundled-chromium"` | Puppeteer's built-in Chromium (default, no setup needed) |
| `"chrome"` | System Chrome — auto-detected by platform |
| `"opera-gx"` | Opera GX — auto-detected on Windows, or set `executablePath` manually |

Set `useDefaultBrowserProfile: true` to reuse your existing browser login session (most natural). Make sure the browser is **closed** before running, or set `killRunningBrowserOnStart: true`.

### Environment variable expansion

`executablePath` and `userDataDir` support shell-style expansion:
- `~` → home directory
- `$VAR` / `${VAR}` → Unix env vars
- `%VAR%` → Windows env vars

## Desktop GUI

A minimal Electron app for editing the config and starting/stopping the bot without a terminal.

```bash
npm run gui              # run in development
npm run build:exe        # build Windows installer → dist/
npm run build:exe:root   # build + copy installer to project root
npm run build:linux      # build Linux AppImage + .deb → dist/
```

> **Note:** The GUI launches the bot by running `node src/session.js`, so Node.js must be installed on the target machine.

## State file

`state.json` is written after every comment. It tracks:

- `accounts.<platform:handle>.lastCommentedPostId` — skip re-commenting the same post
- `accounts.<platform:handle>.commentsToday` — enforce daily limit
- `commentedPostIds.<platform:postId>` — global dedup across all accounts

Delete or reset `state.json` to clear all history.
