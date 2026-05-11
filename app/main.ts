import "dotenv/config";
import { BUILT_BACKEND_URL } from "../src/build-config.js";
import type { BrowserWindow as BrowserWindowType } from "electron";
const { app, BrowserWindow, ipcMain, safeStorage } = await import("electron") as unknown as typeof import("electron");
import path from "node:path";
import fs from "node:fs/promises";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { spawn, type ChildProcess } from "node:child_process";
import http from "node:http";
import https from "node:https";
import { getDefaultUserDataDir, getChromeUserDataDirs, getAvailableBrowsers, launchBrowser, ensureMasterProfile, type PuppeteerConfig } from "../src/x.js";
import { configureStateClient, fetchAppConfig, uploadCookies as uploadCookiesToServer, startRemoteBot, stopRemoteBot, fetchRemoteBotStatus } from "../src/state.js";

import pkg from "electron-updater";
const { autoUpdater } = pkg;

let mainWindow: BrowserWindowType | null = null;
let botProcess: ChildProcess | null = null;
let currentUserId: string | null = null;
let currentToken: string | null = null;
let scheduleTimer: ReturnType<typeof setTimeout> | null = null;
let savedNextRunAt: number | null = null;
let _downloadedUpdateFile: string | null = null;

// Persist savedNextRunAt via local-settings.json so it survives app restarts
function setSavedNextRunAt(val: number | null): void {
  savedNextRunAt = val;
  console.log(`[gui] setSavedNextRunAt: ${val ? new Date(val).toLocaleTimeString() + " (" + Math.round((val - Date.now()) / 60000) + "min)" : "null"}`);
  try {
    const lsPath = localSettingsPath();
    let data: Record<string, unknown> = {};
    try { data = JSON.parse(readFileSync(lsPath, "utf8")); } catch {}
    if (val) data.nextRunAt = val;
    else delete data.nextRunAt;
    writeFileSync(lsPath, JSON.stringify(data, null, 2), "utf8");
    console.log(`[gui] Persisted nextRunAt to ${lsPath}`);
  } catch (e) {
    console.log(`[gui] FAILED to persist nextRunAt: ${(e as Error).message}`);
  }
}
async function loadSavedNextRunAt(): Promise<void> {
  try {
    const raw = await fs.readFile(localSettingsPath(), "utf8");
    const data = JSON.parse(raw) as { nextRunAt?: number };
    if (data.nextRunAt && data.nextRunAt > Date.now()) {
      savedNextRunAt = data.nextRunAt;
      console.log(`[gui] Loaded savedNextRunAt from disk: ${new Date(savedNextRunAt).toLocaleTimeString()} (${Math.round((savedNextRunAt - Date.now()) / 60000)}min from now)`);
    } else {
      savedNextRunAt = null;
      console.log(`[gui] No valid savedNextRunAt on disk (value: ${data.nextRunAt ?? "none"})`);
    }
  } catch { savedNextRunAt = null; console.log("[gui] No local-settings.json found"); }
}

let scheduleIntervalMs = 0;
let sseAbortController: AbortController | null = null;

const BACKEND_URL = process.env.BACKEND_URL ?? BUILT_BACKEND_URL;

/** Get user's headless preference from backend config */
async function getUserHeadless(): Promise<boolean> {
  if (!currentToken) return true;
  try {
    const res = await fetch(`${BACKEND_URL}/api/state/app-config`, { headers: { Authorization: `Bearer ${currentToken}` } });
    const cfg = await res.json() as { headlessMode?: boolean };
    return cfg.headlessMode ?? true;
  } catch { return true; }
}

/** Prepare master profile copy upfront so launchBrowser never has to show popups */
async function prepareMasterProfiles(force = false): Promise<void> {
  const defaultBrowser = (process.platform === "linux" || process.platform === "darwin") ? "chrome" : "opera-gx";
  let localProfiles: Record<string, { dir: string; userDataDir: string }> = {};
  let localBrowser = defaultBrowser;
  try {
    const raw = await fs.readFile(localSettingsPath(), "utf8");
    const ls = JSON.parse(raw) as { platformProfiles?: typeof localProfiles; browser?: string };
    localProfiles = ls.platformProfiles ?? {};
    localBrowser = ls.browser ?? defaultBrowser;
  } catch { /* no settings file yet */ }

  if (localBrowser === "bundled-chromium") return; // no profile to copy

  // Resolve browser executable path
  const exePaths: Record<string, string | undefined> = {
    "opera-gx": [
      `${process.env.LOCALAPPDATA}\\Programs\\Opera GX\\opera.exe`,
      `${process.env.LOCALAPPDATA}\\Programs\\Opera GX\\launcher.exe`,
    ].find(p => p && existsSync(p)),
    "chrome": [
      `${process.env.LOCALAPPDATA}\\Google\\Chrome\\Application\\chrome.exe`,
      `${process.env.PROGRAMFILES}\\Google\\Chrome\\Application\\chrome.exe`,
      `${process.env["PROGRAMFILES(X86)"]}\\Google\\Chrome\\Application\\chrome.exe`,
    ].find(p => p && existsSync(p)),
  };
  const browserExe = exePaths[localBrowser];

  // Collect unique profile+userDataDir combos across platforms
  const seen = new Set<string>();
  for (const platform of ["x", "instagram"] as const) {
    const profile = localProfiles[platform];
    if (!profile) continue;
    const key = `${profile.userDataDir}|${profile.dir}`;
    if (seen.has(key)) continue;
    seen.add(key);
    await ensureMasterProfile(localBrowser, profile.dir, profile.userDataDir, browserExe, force);
  }

  // If no per-platform profiles set, prepare the default profile
  if (seen.size === 0) {
    const userDataDir = getDefaultUserDataDir(localBrowser as "opera-gx" | "chrome");
    if (userDataDir) {
      await ensureMasterProfile(localBrowser, "Default", userDataDir, browserExe, force);
    }
  }
}

// Avoid writing Electron cache into a restricted/roaming CWD (e.g., OneDrive).
const userDataBase = path.join(app.getPath("appData"), "ReplyDude");
app.setPath("userData", userDataBase);
app.commandLine.appendSwitch("disk-cache-dir", path.join(userDataBase, "Cache"));

function getProjectRoot(): string {
  return userDataBase;
}

async function createWindow(): Promise<void> {
  mainWindow = new BrowserWindow({
    width: 1100,
    height: 800,
    icon: path.join(app.getAppPath(), "build", "icon.png"),
    webPreferences: {
      preload: path.join(app.getAppPath(), "app", "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  await mainWindow.loadFile(path.join(app.getAppPath(), "app", "renderer", "index.html"));

  mainWindow.webContents.on("console-message", (_e, level, message, line, sourceId) => {
    const lvl = (["LOG", "WARN", "ERROR"] as const)[Math.min(2, Math.max(0, level - 1))] ?? "LOG";
    console.log(`[renderer:${lvl}] ${message} (${sourceId}:${line})`);
  });
  mainWindow.webContents.on("render-process-gone", (_e, details) => {
    console.log("[renderer] gone:", details);
  });

  if (!app.isPackaged) {
    mainWindow.webContents.openDevTools({ mode: "detach" });
  }

  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

function isBotRunning(): boolean {
  return Boolean(botProcess && !botProcess.killed);
}

const localSettingsPath = () => path.join(getProjectRoot(), "local-settings.json");

async function extractCookiesForPlatform(platform: "x" | "instagram"): Promise<{ cookies: Record<string, unknown>[]; localStorage: Record<string, string>; sessionStorage: Record<string, string> }> {
  const defaultBrowser = (process.platform === "linux" || process.platform === "darwin") ? "chrome" : "opera-gx";
  let localProfiles: Record<string, { dir: string; userDataDir: string }> = {};
  let localBrowser = defaultBrowser;
  try {
    const raw = await fs.readFile(localSettingsPath(), "utf8");
    const ls = JSON.parse(raw) as { platformProfiles?: typeof localProfiles; browser?: string };
    localProfiles = ls.platformProfiles ?? {};
    localBrowser = ls.browser ?? defaultBrowser;
  } catch { /* no settings file yet */ }

  const profileInfo = localProfiles[platform] ?? null;
  const puppeteerConfig: PuppeteerConfig = {
    headless: await getUserHeadless(),
    browser: localBrowser as PuppeteerConfig["browser"],
    killRunningBrowserOnStart: false,
    slowMoMs: 0,
  };

  const { page, cleanup } = await launchBrowser(puppeteerConfig, profileInfo, `extract-${platform}-`);
  try {
    const domain = platform === "x" ? "https://x.com" : "https://www.instagram.com";
    await page.goto(domain, { waitUntil: "domcontentloaded", timeout: 20000 }).catch(() => {});
    const cookies = await page.cookies();
    const sessionCookie = platform === "x"
      ? cookies.find(c => c.name === "auth_token")
      : cookies.find(c => c.name === "sessionid");
    if (!sessionCookie) {
      throw new Error(`Not logged in to ${platform === "x" ? "X (Twitter)" : "Instagram"} in your local browser. Please log in and try again.`);
    }
    const storage = await page.evaluate(() => {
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
      return { localStorage: ls, sessionStorage: ss };
    }).catch(() => ({ localStorage: {} as Record<string, string>, sessionStorage: {} as Record<string, string> }));
    return { cookies: cookies as unknown as Record<string, unknown>[], ...storage };
  } finally {
    await cleanup();
  }
}

function connectRemoteLogs(): void {
  if (sseAbortController) { sseAbortController.abort(); sseAbortController = null; }
  if (!currentToken) return;
  const token = currentToken;
  const controller = new AbortController();
  sseAbortController = controller;

  const url = new URL(`${BACKEND_URL}/api/remote-bot/logs`);
  const client = url.protocol === "https:" ? https : http;

  const req = client.request({
    hostname: url.hostname,
    port: url.port || (url.protocol === "https:" ? 443 : 80),
    path: url.pathname + url.search,
    method: "GET",
    headers: { Authorization: `Bearer ${token}` },
  });

  controller.signal.addEventListener("abort", () => req.destroy());

  req.on("response", (res) => {
    let buf = "";
    res.on("data", (chunk: Buffer) => {
      buf += chunk.toString();
      const parts = buf.split("\n\n");
      buf = parts.pop() ?? "";
      for (const part of parts) {
        const dataLine = part.split("\n").find(l => l.startsWith("data: "));
        if (!dataLine) continue;
        try {
          const msg = JSON.parse(dataLine.slice("data: ".length)) as { text?: string; status?: string; nextRunAt?: number };
          if (msg.status === "running") {
            mainWindow?.webContents.send("bot:scheduled", { nextRunAt: null });
            mainWindow?.webContents.send("bot:status", { running: true });
          } else if (msg.status === "scheduled") {
            mainWindow?.webContents.send("bot:status", { running: false });
            mainWindow?.webContents.send("bot:scheduled", { nextRunAt: msg.nextRunAt ?? null });
          } else if (msg.status === "stopped") {
            mainWindow?.webContents.send("bot:scheduled", { nextRunAt: null });
            mainWindow?.webContents.send("bot:status", { running: false });
            // Bot has stopped — close the SSE connection
            if (sseAbortController) { sseAbortController.abort(); sseAbortController = null; }
          } else if (msg.text) {
            mainWindow?.webContents.send("bot:log", msg.text);
            if (msg.text.includes("[BOT_ALERT]")) {
              const alertText = msg.text.slice(msg.text.indexOf("[BOT_ALERT]") + "[BOT_ALERT]".length).trim();
              mainWindow?.webContents.send("bot:alert", alertText);
              mainWindow?.webContents.send("bot:login-expired", alertText);
            }
          }
        } catch { /* ignore malformed */ }
      }
    });
    res.on("error", (err) => console.log("[sse] stream error:", err.message));
  });

  req.on("error", (err) => {
    if (!controller.signal.aborted) console.log("[sse] request error:", err.message);
  });

  req.end();
}

async function startBotServer(): Promise<void> {
  if (!currentToken) {
    mainWindow?.webContents.send("bot:log", "[gui] Cannot start bot — not logged in.\n");
    return;
  }
  try {
    const appCfg = await fetchAppConfig();
    const enabledPlatforms: ("x" | "instagram")[] = [];
    if (appCfg.platforms.x) enabledPlatforms.push("x");
    if (appCfg.platforms.instagram) enabledPlatforms.push("instagram");
    if (!enabledPlatforms.length) throw new Error("No platforms enabled.");

    for (const platform of enabledPlatforms) {
      mainWindow?.webContents.send("bot:log", `[gui] Extracting ${platform} cookies + storage from local browser...\n`);
      const { cookies, localStorage, sessionStorage } = await extractCookiesForPlatform(platform);
      mainWindow?.webContents.send("bot:log", `[gui] Uploading ${cookies.length} ${platform} cookies + ${Object.keys(localStorage).length} localStorage keys to server...\n`);
      await uploadCookiesToServer(platform, cookies, localStorage, sessionStorage);
    }

    mainWindow?.webContents.send("bot:log", "[gui] Starting server bot...\n");
    await startRemoteBot(currentToken!);
    // Bot is confirmed running — update buttons immediately, don't wait for SSE
    mainWindow?.webContents.send("bot:status", { running: true });
    connectRemoteLogs(); // SSE handles async events: logs + "stopped" when bot exits
  } catch (err) {
    mainWindow?.webContents.send("bot:log", `[gui] Failed to start server bot: ${(err as Error)?.message ?? err}\n`);
    mainWindow?.webContents.send("bot:status", { running: false, exitCode: 1 });
  }
}

async function stopBotServer(): Promise<void> {
  try {
    await stopRemoteBot();
  } catch { /* nothing running — ignore */ }
  // Always force stopped state — don't rely on SSE which may be slow or already closed
  if (sseAbortController) { sseAbortController.abort(); sseAbortController = null; }
  mainWindow?.webContents.send("bot:scheduled", { nextRunAt: null });
  mainWindow?.webContents.send("bot:status", { running: false });
}

async function startBot(): Promise<void> {
  if (isBotRunning()) return;
  if (scheduleTimer) return; // already scheduled
  if (!currentToken) {
    mainWindow?.webContents.send("bot:log", "[gui] Cannot start bot — not logged in.\n");
    return;
  }

  // If there's a saved nextRunAt still in the future, start bot in idle-only mode
  // (doom scroll + notifications + engagement) until the scheduled flow time.
  console.log(`[gui] startBot called — savedNextRunAt=${savedNextRunAt}, now=${Date.now()}, diff=${savedNextRunAt ? Math.round((savedNextRunAt - Date.now()) / 60000) : "null"}min`);

  // If resuming from a saved schedule, tell the bot to idle until that time before first flow.
  const idleFirstUntil = (savedNextRunAt && savedNextRunAt > Date.now() + 5000) ? savedNextRunAt : undefined;
  if (idleFirstUntil) {
    const remaining = Math.round((idleFirstUntil - Date.now()) / 60000);
    console.log(`[gui] Resuming with idle-first for ~${remaining}min before next flow`);
    mainWindow?.webContents.send("bot:scheduled", { nextRunAt: idleFirstUntil });
  }

  const workerPath = path.join(app.getAppPath(), "dist", "app", "bot-worker.js");

  botProcess = spawn(
    process.execPath,
    [workerPath, "--token", currentToken!],
    {
      cwd: getProjectRoot(),
      windowsHide: false,
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: "1",
        XAUTO_APP_PATH: app.getAppPath(),
        XAUTO_DATA_PATH: getProjectRoot(),
        XAUTO_RESOURCES_PATH: process.resourcesPath,
        BACKEND_URL,
        ...(idleFirstUntil ? { XAUTO_IDLE_FIRST_UNTIL: String(idleFirstUntil) } : {}),
      },
    }
  );

  botProcess.on("error", (err) => {
    mainWindow?.webContents.send("bot:log", `[gui] Failed to start bot: ${err?.message ?? err}\n`);
    mainWindow?.webContents.send("bot:status", { running: false, exitCode: 1 });
    mainWindow?.webContents.send("bot:scheduled", { nextRunAt: null });
    mainWindow?.webContents.send("bot:platform-status", { platform: "x", state: "" });
    mainWindow?.webContents.send("bot:platform-status", { platform: "instagram", state: "" });
    botProcess = null;
  });

  botProcess.stdout?.on("data", (buf: Buffer) => {
    const text = buf.toString();
    for (const line of text.split("\n")) {
      if (line.startsWith("[BOT_ALERT]")) {
        mainWindow?.webContents.send("bot:alert", line.slice("[BOT_ALERT]".length).trim());
      }
      // Bot entered idle mode — show countdown to next flow in the GUI
      if (line.startsWith("[BOT_SCHEDULED]")) {
        const ts = Number(line.slice("[BOT_SCHEDULED]".length).trim());
        if (ts > 0) mainWindow?.webContents.send("bot:scheduled", { nextRunAt: ts });
      }
      // Rate limit: [BOT_RATELIMIT] x:2:3 (platform:used:max)
      if (line.startsWith("[BOT_RATELIMIT]")) {
        const payload = line.slice("[BOT_RATELIMIT]".length).trim();
        const [platform, used, max] = payload.split(":");
        if (platform && used && max) mainWindow?.webContents.send("bot:ratelimit", { platform, used: Number(used), max: Number(max) });
      }
      // Per-platform status: [BOT_STATUS] x:running, x:idle:1234567890, instagram:idle, etc.
      if (line.startsWith("[BOT_STATUS]")) {
        const payload = line.slice("[BOT_STATUS]".length).trim();
        const parts = payload.split(":");
        const platform = parts[0];
        const state = parts[1];
        const idleUntil = parts[2] ? Number(parts[2]) : undefined;
        if (platform && state) mainWindow?.webContents.send("bot:platform-status", { platform, state, idleUntil });
      }
    }
    mainWindow?.webContents.send("bot:log", text);
  });
  botProcess.stderr?.on("data", (buf: Buffer) => mainWindow?.webContents.send("bot:log", buf.toString()));
  botProcess.on("exit", async (code) => {
    botProcess = null;
    mainWindow?.webContents.send("bot:status", { running: false, exitCode: code ?? 0 });
    mainWindow?.webContents.send("bot:scheduled", { nextRunAt: null });
    setSavedNextRunAt(null);
    scheduleIntervalMs = 0;
    // Bot loops internally — clean exit means user stopped it or fatal error.
    // No auto-restart needed.
  });

  mainWindow?.webContents.send("bot:status", { running: true });
}

function stopBot(): void {
  if (scheduleTimer) { clearTimeout(scheduleTimer); scheduleTimer = null; }
  scheduleIntervalMs = 0;

  // Persist next flow time so restarting resumes with idle mode until then
  if (!savedNextRunAt || savedNextRunAt < Date.now()) {
    const ms = (Math.floor(Math.random() * 46) + 45) * 60 * 1000;
    setSavedNextRunAt(Date.now() + ms);
  }
  if (sseAbortController) { sseAbortController.abort(); sseAbortController = null; }
  mainWindow?.webContents.send("bot:scheduled", { nextRunAt: null });

  if (isBotRunning()) {
    const proc = botProcess!;
    botProcess = null;
    if (process.platform === "win32") {
      try { spawn("taskkill", ["/PID", String(proc.pid), "/T", "/F"], { windowsHide: true }); } catch { /* ignore */ }
    } else {
      try { proc.kill("SIGTERM"); } catch { /* ignore */ }
    }
  }

  // Always notify renderer — covers both running and scheduled-idle states
  mainWindow?.webContents.send("bot:status", { running: false });
}

// Engagement checks and notification monitoring now run inline in the bot
// session (idle mode) — no separate worker processes needed.

app.whenReady().then(async () => {
  await loadSavedNextRunAt();
  const root = getProjectRoot();
  await fs.mkdir(root, { recursive: true });
  await createWindow();

  // Check if we should auto-start after update — flag will be consumed after login
  try {
    const raw = await fs.readFile(localSettingsPath(), "utf8");
    const ls = JSON.parse(raw) as { autoStartAfterUpdate?: boolean };
    if (ls.autoStartAfterUpdate) {
      console.log("[updater] Auto-start flag detected — will start bot after login");
      delete ls.autoStartAfterUpdate;
      await fs.writeFile(localSettingsPath(), JSON.stringify(ls, null, 2), "utf8");
      // Send to renderer after a delay to ensure it's loaded and listening
      setTimeout(() => {
        mainWindow?.webContents.send("bot:auto-start-after-update", {});
      }, 3000);
    }
  } catch { /* no settings file yet */ }

  // Auto-update — fully automatic: detect → download → save state → restart → resume
  if (app.isPackaged) {
    autoUpdater.logger = console;
    autoUpdater.autoDownload = true; // download immediately when update found
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.requestHeaders = { "Deploy-Token": "gldt-DFoLGimRse2MhRyg6zd_" };
    autoUpdater.on("update-available", (info: { version: string }) => {
      console.log(`[updater] Update available: ${info.version} — downloading automatically`);
      mainWindow?.webContents.send("update:available", { version: info.version });
    });
    autoUpdater.on("download-progress", (progress: { percent: number }) => {
      mainWindow?.webContents.send("update:progress", { percent: Math.round(progress.percent) });
    });
    autoUpdater.on("update-downloaded", (info: { version: string }) => {
      _downloadedUpdateFile = (info as unknown as { downloadedFile?: string })?.downloadedFile ?? null;
      console.log(`[updater] Update downloaded: ${_downloadedUpdateFile ?? "unknown path"}`);
      // Only restart if bot is NOT in an active session — wait if running
      const tryInstall = async () => {
        if (isBotRunning()) {
          console.log("[updater] Bot session active — waiting to finish before installing");
          mainWindow?.webContents.send("update:waiting", { reason: "Bot session is running — update will install after it finishes" });
          // Check every 30 seconds until bot stops
          setTimeout(tryInstall, 30000);
          return;
        }
        console.log("[updater] Bot is idle — saving state and installing update");
        // Save state so we resume after restart
        try {
          const lsPath = localSettingsPath();
          let data: Record<string, unknown> = {};
          try { data = JSON.parse(readFileSync(lsPath, "utf8")); } catch {}
          data.autoStartAfterUpdate = true;
          if (savedNextRunAt) data.nextRunAt = savedNextRunAt;
          writeFileSync(lsPath, JSON.stringify(data, null, 2), "utf8");
        } catch {}

        // Check if installed via .deb — needs user action for install
        const isDebInstall = process.platform === "linux" && (process.execPath.startsWith("/usr/") || process.execPath.startsWith("/opt/"));
        if (isDebInstall) {
          // Show button in UI — user clicks to trigger pkexec password prompt
          mainWindow?.webContents.send("update:deb-ready", {});
        } else {
          // AppImage or Windows — auto-install
          mainWindow?.webContents.send("update:downloaded", {});
          setTimeout(() => autoUpdater.quitAndInstall(false, true), 3000);
        }
      };
      tryInstall();
    });
    autoUpdater.on("error", (err: Error) => {
      console.log(`[updater] Error: ${err.message}`);
    });
    // Check backend for latest version on startup
    setTimeout(async () => {
      try {
        const res = await fetch(`${BACKEND_URL}/api/latest-version`);
        if (res.ok) {
          const { version } = await res.json() as { version: string | null };
          if (version && version !== app.getVersion()) {
            console.log(`[updater] Backend reports latest: ${version}, current: ${app.getVersion()}`);
            autoUpdater.checkForUpdates().catch(() => {});
          }
        }
      } catch { /* ignore */ }
    }, 10000);
  }
});

app.on("window-all-closed", () => {
  stopBot();
  if (process.platform !== "darwin") app.quit();
});

ipcMain.handle("backend:url", () => BACKEND_URL);
ipcMain.handle("backend:wsUrl", () => `${BACKEND_URL.replace(/^http/, "ws")}/ws`);
ipcMain.handle("app:platform", () => process.platform);
ipcMain.handle("app:version", () => app.getVersion());
ipcMain.handle("update:check", () => { if (app.isPackaged) autoUpdater.checkForUpdates().catch(() => {}); return { ok: true }; });
ipcMain.handle("update:download", () => { autoUpdater.downloadUpdate().catch(() => {}); return { ok: true }; });
ipcMain.handle("update:install", () => { autoUpdater.quitAndInstall(); return { ok: true }; });
ipcMain.handle("update:install-deb", async () => {
  try {
    // Use the path captured from update-downloaded event first
    let debPath = _downloadedUpdateFile && _downloadedUpdateFile.endsWith(".deb") ? _downloadedUpdateFile : "";

    // Fallback: search common locations
    if (!debPath) {
      const searchDirs = [
        path.join(app.getPath("userData"), "pending"),
        app.getPath("userData"),
        app.getPath("temp"),
        "/tmp",
      ];
      for (const dir of searchDirs) {
        try {
          const files = (await import("node:fs")).readdirSync(dir);
          const deb = files.find((f: string) => f.endsWith(".deb"));
          if (deb) { debPath = path.join(dir, deb); break; }
        } catch { /* dir doesn't exist */ }
      }
    }
    if (!debPath) return { ok: false, error: "Could not find downloaded .deb file" };

    console.log(`[updater] Installing .deb via pkexec: ${debPath}`);
    // Save state for auto-start after restart
    try {
      const lsPath = localSettingsPath();
      let data: Record<string, unknown> = {};
      try { data = JSON.parse(readFileSync(lsPath, "utf8")); } catch {}
      data.autoStartAfterUpdate = true;
      if (savedNextRunAt) data.nextRunAt = savedNextRunAt;
      writeFileSync(lsPath, JSON.stringify(data, null, 2), "utf8");
    } catch {}

    const { execSync } = await import("node:child_process");
    execSync(`pkexec dpkg -i "${debPath}"`, { timeout: 120000 });
    console.log("[updater] .deb installed — restarting");
    app.relaunch();
    app.exit(0);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
});
ipcMain.handle("app:availableBrowsers", () => getAvailableBrowsers());

// ── Auth IPC ─────────────────────────────────────────────────────────────────

ipcMain.handle("auth:login", async (_evt, { username, password }: { username: string; password: string }) => {
  try {
    const res = await fetch(`${BACKEND_URL}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });
    const data = await res.json() as { ok?: boolean; token?: string; userId?: string; error?: string };
    if (!res.ok || !data.token) return { ok: false, error: data.error ?? "Login failed" };
    currentUserId = data.userId ?? username;
    currentToken = data.token;
    configureStateClient(BACKEND_URL, currentToken);
    // Auto-backfill missing Instagram post authors 3 min after login
    setTimeout(() => { runPostAuthorBackfill().catch(() => {}); }, 3 * 60 * 1000);
    // Start trending scraper timer
    setTimeout(() => startTrendingTimer(), 60000);
    return { ok: true, userId: currentUserId };
  } catch (err) {
    const msg = (err as NodeJS.ErrnoException)?.cause
      ? `${(err as Error).message}: ${String((err as NodeJS.ErrnoException).cause)}`
      : String((err as Error)?.message ?? err);
    console.error("[auth:login] fetch error:", msg);
    return { ok: false, error: `Cannot reach backend (${BACKEND_URL}): ${msg}` };
  }
});

const savedCredsPath = () => path.join(getProjectRoot(), ".saved-creds");

ipcMain.handle("auth:saveCredentials", async (_evt, { username, password }: { username: string; password: string }) => {
  try {
    if (safeStorage.isEncryptionAvailable()) {
      const encrypted = safeStorage.encryptString(password);
      await fs.writeFile(savedCredsPath(), JSON.stringify({ username, password: encrypted.toString("base64") }), "utf8");
    } else {
      await fs.writeFile(savedCredsPath(), JSON.stringify({ username, password: Buffer.from(password).toString("base64"), plain: true }), "utf8");
    }
    return { ok: true };
  } catch { return { ok: false }; }
});

ipcMain.handle("auth:loadCredentials", async () => {
  try {
    const raw = JSON.parse(await fs.readFile(savedCredsPath(), "utf8")) as { username: string; password: string; plain?: boolean };
    const password = raw.plain
      ? Buffer.from(raw.password, "base64").toString("utf8")
      : safeStorage.decryptString(Buffer.from(raw.password, "base64"));
    return { ok: true, username: raw.username, password };
  } catch { return { ok: false }; }
});

ipcMain.handle("auth:clearCredentials", async () => {
  try { await fs.unlink(savedCredsPath()); } catch { /* already gone */ }
  try { await fs.unlink(savedTokenPath()); } catch { /* already gone */ }
  return { ok: true };
});

// Save/load JWT token directly (for wallet logins — no username/password)
const savedTokenPath = () => path.join(getProjectRoot(), ".saved-token");

ipcMain.handle("auth:saveToken", async (_evt, { token, userId }: { token: string; userId: string }) => {
  try {
    const tokenPath = savedTokenPath();
    console.log(`[auth] Saving token for ${userId} to ${tokenPath}`);
    if (safeStorage.isEncryptionAvailable()) {
      const encrypted = safeStorage.encryptString(token);
      await fs.writeFile(tokenPath, JSON.stringify({ userId, token: encrypted.toString("base64") }), "utf8");
    } else {
      await fs.writeFile(tokenPath, JSON.stringify({ userId, token: Buffer.from(token).toString("base64"), plain: true }), "utf8");
    }
    console.log(`[auth] Token saved successfully`);
    return { ok: true };
  } catch (e) {
    console.error(`[auth] Failed to save token:`, (e as Error).message);
    return { ok: false };
  }
});

ipcMain.handle("auth:loadToken", async () => {
  try {
    const tokenPath = savedTokenPath();
    const raw = JSON.parse(await fs.readFile(tokenPath, "utf8")) as { userId: string; token: string; plain?: boolean };
    const token = raw.plain
      ? Buffer.from(raw.token, "base64").toString("utf8")
      : safeStorage.decryptString(Buffer.from(raw.token, "base64"));
    console.log(`[auth] Loaded saved token for ${raw.userId}`);
    return { ok: true, userId: raw.userId, token };
  } catch (e) {
    console.log(`[auth] No saved token found: ${(e as Error).message}`);
    return { ok: false };
  }
});

ipcMain.handle("auth:loginWithToken", async (_evt, { token, userId }: { token: string; userId: string }) => {
  try {
    // Verify token is still valid by hitting the backend
    const res = await fetch(`${BACKEND_URL}/api/state/app-config`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return { ok: false, error: "Token expired" };
    currentToken = token;
    currentUserId = userId;
    configureStateClient(BACKEND_URL, currentToken);
    return { ok: true, userId };
  } catch (err) {
    return { ok: false, error: String((err as Error)?.message ?? err) };
  }
});

ipcMain.handle("auth:logout", async () => {
  currentUserId = null;
  currentToken = null;
  stopBot();
  // Clear saved credentials and tokens
  try { await fs.unlink(savedCredsPath()); } catch {}
  try { await fs.unlink(savedTokenPath()); } catch {}
  return { ok: true };
});

ipcMain.handle("auth:getUser", async () => {
  return { userId: currentUserId };
});

// ── Profiles IPC ─────────────────────────────────────────────────────────────

async function scanProfilesInDir(userDataDir: string): Promise<{ dir: string; name: string; userDataDir: string }[]> {
  // Try reading profile list from Local State (Chromium standard)
  try {
    const localStateRaw = await fs.readFile(path.join(userDataDir, "Local State"), "utf8");
    const localState = JSON.parse(localStateRaw) as {
      profile?: { info_cache?: Record<string, { name?: string }> };
    };
    const cache = localState?.profile?.info_cache ?? {};
    const fromCache = (await Promise.all(
      Object.entries(cache).map(async ([dir, info]) => {
        try { await fs.access(path.join(userDataDir, dir)); } catch { return null; }
        return { dir, name: info.name || dir, userDataDir };
      })
    )).filter((p): p is NonNullable<typeof p> => p !== null);
    if (fromCache.length > 0) return fromCache;
  } catch { /* dir unreadable or no Local State */ }

  // Fallback: scan for profile dirs directly (e.g. Opera GX which may not populate info_cache)
  try {
    const entries = await fs.readdir(userDataDir, { withFileTypes: true });
    const profileDirs = entries
      .filter(e => e.isDirectory() && (e.name === "Default" || /^Profile \d+$/.test(e.name)))
      .map(e => ({ dir: e.name, name: e.name, userDataDir }));
    if (profileDirs.length > 0) return profileDirs;
  } catch { /* ignore */ }

  return [];
}

/** Short label for which Chrome/Chromium user-data root a profile belongs to (for disambiguation in the UI). */
function chromeDataRootLabel(userDataDir: string): string {
  const u = userDataDir.replace(/\\/g, "/").toLowerCase();
  if (u.includes("google-chrome-unstable")) return "Chrome Unstable";
  if (u.includes("google-chrome-beta")) return "Chrome Beta";
  if (u.includes("google-chrome")) return "Google Chrome";
  if (u.includes("chromium")) return "Chromium";
  return path.basename(userDataDir);
}

ipcMain.handle("config:listProfiles", async (_evt, { browser }: { browser: "opera-gx" | "chrome" | "bundled-chromium" }) => {
  if (browser === "opera-gx") {
    const userDataDir = getDefaultUserDataDir("opera-gx");
    if (!userDataDir) return { ok: false, profiles: [] };

    // Main profile (Opera GX Stable/Default)
    const profiles = await scanProfilesInDir(userDataDir);

    // Side profiles: stored in a sibling dir "Opera GX Stable_side_profiles/<hex_id>/"
    // Each hex_id folder is itself a userDataDir with its own Default profile
    const sideProfilesBase = `${userDataDir}_side_profiles`;
    try {
      const sideDirs = await fs.readdir(sideProfilesBase, { withFileTypes: true });
      for (const entry of sideDirs) {
        if (!entry.isDirectory()) continue;
        const sideUserDataDir = path.join(sideProfilesBase, entry.name);
        const sideProfiles = await scanProfilesInDir(sideUserDataDir);
        profiles.push(...sideProfiles.map(p => ({ ...p, name: `Side: ${p.name}` })));
      }
    } catch { /* no side profiles dir */ }

    return { ok: true, profiles };
  }
  if (browser === "chrome") {
    const dirs = getChromeUserDataDirs();
    if (!dirs.length) return { ok: false, profiles: [] };
    const all = (await Promise.all(dirs.map(scanProfilesInDir))).flat();
    const profiles = all.map(p => ({
      ...p,
      name: `${p.name} (${chromeDataRootLabel(p.userDataDir)})`,
    }));
    return { ok: true, profiles };
  }
  return { ok: false, profiles: [] };
});

// ── Local Settings IPC ────────────────────────────────────────────────────────

ipcMain.handle("localSettings:load", async () => {
  try {
    const raw = await fs.readFile(localSettingsPath(), "utf8");
    return { ok: true, data: JSON.parse(raw) };
  } catch {
    return { ok: true, data: {} };
  }
});

ipcMain.handle("localSettings:save", async (_evt, data: unknown) => {
  const oldRaw = await fs.readFile(localSettingsPath(), "utf8").catch(() => "{}");
  await fs.writeFile(localSettingsPath(), JSON.stringify(data, null, 2), "utf8");
  // Browser profile changes take effect on the next bot session (single-browser model)
  return { ok: true };
});

// ── Backend API proxy IPC ─────────────────────────────────────────────────────

ipcMain.handle("api:get", async (_evt, { path: apiPath }: { path: string }) => {
  if (!currentToken) return { ok: false, error: "Not logged in" };
  try {
    const res = await fetch(`${BACKEND_URL}${apiPath}`, {
      headers: { Authorization: `Bearer ${currentToken}` },
    });
    const data = await res.json();
    return { ok: res.ok, data };
  } catch (err) {
    return { ok: false, error: String((err as Error)?.message ?? err) };
  }
});

ipcMain.handle("api:put", async (_evt, { path: apiPath, body }: { path: string; body: unknown }) => {
  if (!currentToken) return { ok: false, error: "Not logged in" };
  try {
    const res = await fetch(`${BACKEND_URL}${apiPath}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${currentToken}` },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    return { ok: res.ok, data };
  } catch (err) {
    return { ok: false, error: String((err as Error)?.message ?? err) };
  }
});

ipcMain.handle("api:public-post", async (_evt, { path: apiPath, body }: { path: string; body: unknown }) => {
  try {
    const res = await fetch(`${BACKEND_URL}${apiPath}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    return { ok: res.ok, data };
  } catch (err) {
    return { ok: false, error: String((err as Error)?.message ?? err) };
  }
});

ipcMain.handle("get:backendUrl", () => BACKEND_URL);
ipcMain.handle("open:external", async (_evt, url: string) => {
  const { shell } = await import("electron");
  if (url.startsWith("http")) shell.openExternal(url);
});
ipcMain.handle("get:landingUrl", () => process.env.LANDING_URL ?? "https://replydude.ai");

ipcMain.handle("auth:walletChallenge", async () => {
  try {
    const res = await fetch(`${BACKEND_URL}/api/wallet/challenge`, { method: "POST", headers: { "Content-Type": "application/json" } });
    const data = await res.json();
    // Point to the landing page which hosts the wallet signing UI
    if (data.sessionId) {
      const landingUrl = process.env.LANDING_URL ?? "https://replydude.ai";
      console.log("[wallet] LANDING_URL =", process.env.LANDING_URL, "→", landingUrl);
      data.url = `${landingUrl}?s=${data.sessionId}`;
    }
    return { ok: res.ok, ...data };
  } catch (err) {
    return { ok: false, error: String((err as Error)?.message ?? err) };
  }
});

ipcMain.handle("auth:walletStatus", async (_evt, { sessionId }: { sessionId: string }) => {
  try {
    const res = await fetch(`${BACKEND_URL}/api/wallet/status?s=${encodeURIComponent(sessionId)}`);
    const data = await res.json();
    if (data.status === "completed" && data.token) {
      currentToken = data.token;
      currentUserId = data.userId;
      configureStateClient(BACKEND_URL, currentToken as string);
    }
    return data;
  } catch (err) {
    return { status: "error", error: String((err as Error)?.message ?? err) };
  }
});

ipcMain.handle("api:post", async (_evt, { path: apiPath, body }: { path: string; body: unknown }) => {
  if (!currentToken) return { ok: false, error: "Not logged in" };
  try {
    // Long timeout for AI campaign calls
    const isLongCall = apiPath.includes("/generate") || apiPath.includes("/analyze-step");
    const res = await fetch(`${BACKEND_URL}${apiPath}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${currentToken}` },
      body: JSON.stringify(body),
      ...(isLongCall ? { signal: AbortSignal.timeout(600000) } : {}),
    });
    const data = await res.json();
    return { ok: res.ok, data };
  } catch (err) {
    return { ok: false, error: String((err as Error)?.message ?? err) };
  }
});

ipcMain.handle("api:delete", async (_evt, { path: apiPath, body }: { path: string; body?: unknown }) => {
  if (!currentToken) return { ok: false, error: "Not logged in" };
  try {
    const res = await fetch(`${BACKEND_URL}${apiPath}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${currentToken}`, ...(body ? { "Content-Type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const data = await res.json();
    return { ok: res.ok, data };
  } catch (err) {
    return { ok: false, error: String((err as Error)?.message ?? err) };
  }
});

// ── Bot IPC ───────────────────────────────────────────────────────────────────

ipcMain.handle("bot:scheduleAt", async (_evt, { startAt }: { startAt: number }) => {
  if (!currentToken) return { ok: false, error: "Not logged in" };
  const remaining = startAt - Date.now();
  if (remaining < 5000) {
    // Too close or in the past — start now
    scheduleIntervalMs = -1;
    startBot();
    return { ok: true };
  }
  setSavedNextRunAt(startAt);
  scheduleIntervalMs = -1;
  mainWindow?.webContents.send("bot:scheduled", { nextRunAt: startAt });
  scheduleTimer = setTimeout(() => {
    scheduleTimer = null;
    setSavedNextRunAt(null);
    startBot();
  }, remaining);
  return { ok: true };
});

ipcMain.handle("bot:start", async () => {
  if (currentToken) {
    try {
      const appCfg = await fetchAppConfig();
      if (appCfg.runOnServer) {
        await startBotServer();
        return { ok: true };
      }
    } catch { /* fall through to local */ }
  }
  // Prepare master profile copies upfront (handles popup + cookies) before any browser launch
  try {
    await prepareMasterProfiles();
  } catch (err) {
    mainWindow?.webContents.send("bot:log", `[gui] ${(err as Error).message}\n`);
    return { ok: false, error: (err as Error).message };
  }
  scheduleIntervalMs = -1; // sentinel: read from timing endpoint on next exit
  startBot();
  return { ok: true };
});

ipcMain.handle("bot:refresh-master-profile", async () => {
  try {
    mainWindow?.webContents.send("bot:log", "[gui] Refreshing master profile from main browser...\n");
    await prepareMasterProfiles(true);
    mainWindow?.webContents.send("bot:log", "[gui] Master profile refreshed.\n");
    return { ok: true };
  } catch (err) {
    const msg = (err as Error).message;
    mainWindow?.webContents.send("bot:log", `[gui] Failed to refresh master profile: ${msg}\n`);
    return { ok: false, error: msg };
  }
});

ipcMain.handle("bot:stop", async () => {
  if (currentToken) {
    try {
      const appCfg = await fetchAppConfig();
      if (appCfg.runOnServer) {
        await stopBotServer();
        return { ok: true };
      }
    } catch { /* fall through to local */ }
  }
  stopBot();
  return { ok: true };
});

ipcMain.handle("bot:isRunning", async () => {
  if (currentToken) {
    try {
      const appCfg = await fetchAppConfig();
      if (appCfg.runOnServer) {
        const status = await fetchRemoteBotStatus();
        // Reconnect SSE log stream if bot is running and we're not already connected
        if (status.running && !sseAbortController) connectRemoteLogs();
        // Push status + scheduled state to renderer so UI reflects external starts
        if (status.running) {
          mainWindow?.webContents.send("bot:status", { running: true });
          mainWindow?.webContents.send("bot:scheduled", { nextRunAt: null });
        } else if ((status as Record<string, unknown>).status === "scheduled") {
          mainWindow?.webContents.send("bot:status", { running: false });
          mainWindow?.webContents.send("bot:scheduled", { nextRunAt: (status as Record<string, unknown>).nextRunAt ?? null });
        }
        return { running: status.running };
      }
    } catch { /* fall through to local */ }
  }
  return { running: isBotRunning() };
});

// ── Debug IPC ─────────────────────────────────────────────────────────────────

ipcMain.handle("debug:run", async (_evt, params: Record<string, unknown>) => {
  if (!currentToken) return { ok: false, error: "Not logged in" };

  const workerPath = path.join(app.getAppPath(), "dist", "app", "debug-worker.js");

  return new Promise<{ ok: boolean; comment?: string; skipped?: boolean; error?: string }>((resolve) => {
    const child = spawn(
      process.execPath,
      [workerPath],
      {
        cwd: getProjectRoot(),
        windowsHide: false,
        env: {
          ...process.env,
          ELECTRON_RUN_AS_NODE: "1",
          XAUTO_APP_PATH: app.getAppPath(),
          XAUTO_DATA_PATH: getProjectRoot(),
          XAUTO_RESOURCES_PATH: process.resourcesPath,
          BACKEND_URL,
          XAUTO_DEBUG_PARAMS: JSON.stringify({ ...params, token: currentToken }),
        },
      }
    );

    let finalComment: string | undefined;

    const handleLine = (line: string) => {
      if (!line.trim()) return;
      try {
        const msg = JSON.parse(line) as { type: string; level?: string; message?: string; comment?: string; skipped?: boolean; error?: string };
        if (msg.type === "log") {
          mainWindow?.webContents.send("debug:log", { level: msg.level ?? "info", message: msg.message ?? "" });
        } else if (msg.type === "result") {
          if (msg.skipped) { resolve({ ok: true, skipped: true, comment: "" }); return; }
          finalComment = msg.comment;
        } else if (msg.type === "error") {
          mainWindow?.webContents.send("debug:log", { level: "error", message: msg.error ?? "Unknown error" });
        }
      } catch { /* not JSON — pass raw as log */ }
    };

    let buf = "";
    child.stdout?.on("data", (chunk: Buffer) => {
      buf += chunk.toString();
      const lines = buf.split("\n");
      buf = lines.pop() ?? "";
      lines.forEach(handleLine);
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      mainWindow?.webContents.send("debug:log", { level: "info", message: chunk.toString().trim() });
    });

    child.on("exit", (code) => {
      if (buf.trim()) handleLine(buf);
      if (finalComment !== undefined) {
        resolve({ ok: true, comment: finalComment });
      } else {
        resolve({ ok: false, error: code !== 0 ? `Process exited with code ${code}` : "No result returned" });
      }
    });

    child.on("error", (err) => {
      resolve({ ok: false, error: err.message });
    });
  });
});

// ── Engagement Refetch IPC ────────────────────────────────────────────────────

ipcMain.handle("engagement:refetch", async (_evt, postId: string) => {
  if (!currentToken) return { ok: false, error: "Not logged in" };

  // Reset the checks via API so they're due immediately
  try {
    const res = await fetch(`${BACKEND_URL}/api/engagement/refetch`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${currentToken}` },
      body: JSON.stringify({ postId }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({})) as { error?: string };
      return { ok: false, error: body.error ?? `HTTP ${res.status}` };
    }
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }

  // Engagement checks are now handled inline during idle mode.
  // The refetched checks will be picked up during the next engagement check cycle.
  return { ok: true };
});

// Notification monitor removed — notifications are now handled inline by the
// bot session during flow and idle modes (single-browser architecture).

// ── Account Verification IPC ─────────────────────────────────────────────────

ipcMain.handle("verify:accounts", async (_evt, accounts: Array<{ handle: string; platform: "x" | "instagram" }>) => {
  const defaultBrowser = (process.platform === "linux" || process.platform === "darwin") ? "chrome" : "opera-gx";
  let localProfiles: Record<string, { dir: string; userDataDir: string }> = {};
  let localBrowser = defaultBrowser;
  try {
    const raw = await fs.readFile(localSettingsPath(), "utf8");
    const ls = JSON.parse(raw) as { platformProfiles?: typeof localProfiles; browser?: string };
    localProfiles = ls.platformProfiles ?? {};
    localBrowser = ls.browser ?? defaultBrowser;
  } catch { /* no settings */ }

  const puppeteerConfig: PuppeteerConfig = {
    headless: await getUserHeadless(),
    browser: localBrowser as PuppeteerConfig["browser"],
    killRunningBrowserOnStart: false,
    slowMoMs: 0,
  };

  const results: Array<{ handle: string; platform: string; exists: boolean }> = [];

  // Group by platform so we open one browser per platform
  const xAccounts = accounts.filter(a => a.platform === "x");
  const igAccounts = accounts.filter(a => a.platform === "instagram");

  for (const [platform, accts] of [["x", xAccounts], ["instagram", igAccounts]] as const) {
    if (!accts.length) continue;

    let page: Awaited<ReturnType<typeof launchBrowser>>["page"] | null = null;
    let cleanup: (() => Promise<void>) = async () => {};

    try {
      const launched = await launchBrowser(puppeteerConfig, localProfiles[platform] ?? null, `verify-${platform}-`);
      page = launched.page;
      cleanup = launched.cleanup;

      for (const acct of accts) {
        const handle = acct.handle.replace(/^@/, "");
        const url = platform === "x" ? `https://x.com/${handle}` : `https://www.instagram.com/${handle}/`;

        try {
          await page.goto(url, { waitUntil: "domcontentloaded", timeout: 15000 });
          await new Promise(r => setTimeout(r, 2000));

          const exists = await page.evaluate((plat) => {
            const text = document.body?.innerText ?? "";
            if (plat === "x") {
              // X shows "This account doesn't exist" or "Account suspended"
              if (text.includes("doesn't exist") || text.includes("does not exist") || text.includes("Account suspended")) return false;
              // Check for profile indicators
              return !!document.querySelector('[data-testid="UserName"], [data-testid="UserProfileHeader_Items"]');
            } else {
              // Instagram shows "Sorry, this page isn't available"
              if (text.includes("this page isn't available") || text.includes("this page is not available")) return false;
              return !!document.querySelector('header section, main [role="tablist"]');
            }
          }, platform);

          results.push({ handle, platform, exists });
        } catch {
          // Timeout or nav error — give benefit of doubt
          results.push({ handle, platform, exists: true });
        }
      }
    } catch {
      // Browser launch failed — mark all as unknown (exists: true)
      for (const acct of accts) results.push({ handle: acct.handle, platform, exists: true });
    } finally {
      await cleanup();
    }
  }

  return results;
});

// Backfill postAuthor for Instagram comments by visiting each post URL
let _backfillRunning = false;
async function runPostAuthorBackfill(): Promise<{ ok: boolean; filled?: number; error?: string }> {
  if (_backfillRunning) return { ok: false, error: "Already running" };
  if (!currentToken) return { ok: false, error: "Not logged in" };
  _backfillRunning = true;

  try {
    const res = await fetch(`${BACKEND_URL}/api/state/missing-post-authors?platform=instagram`, {
      headers: { Authorization: `Bearer ${currentToken}` },
    });
    const docs = await res.json() as Array<{ _id: string; postUrl: string }>;
    if (!docs.length) { _backfillRunning = false; return { ok: true, filled: 0 }; }

    console.log(`[backfill] Found ${docs.length} Instagram comments missing post author`);
    mainWindow?.webContents.send("bot:log", `[backfill] Found ${docs.length} Instagram comments missing post author\n`);

    const defaultBrowser = (process.platform === "linux" || process.platform === "darwin") ? "chrome" : "opera-gx";
    let localProfiles: Record<string, { dir: string; userDataDir: string }> = {};
    let localBrowser = defaultBrowser;
    try {
      const raw = await fs.readFile(localSettingsPath(), "utf8");
      const ls = JSON.parse(raw) as { platformProfiles?: typeof localProfiles; browser?: string };
      localProfiles = ls.platformProfiles ?? {};
      localBrowser = ls.browser ?? defaultBrowser;
    } catch { /* no settings */ }

    const { launchBrowser } = await import("../src/x.js");
    const launched = await launchBrowser(
      { headless: await getUserHeadless(), browser: localBrowser as "chrome" | "opera-gx", killRunningBrowserOnStart: false, slowMoMs: 0 },
      localProfiles["instagram"] ?? null,
      "backfill-"
    );

    let filled = 0;
    try {
      for (const doc of docs) {
        try {
          await launched.page.goto(doc.postUrl, { waitUntil: "domcontentloaded", timeout: 15000 });
          await new Promise(r => setTimeout(r, 3000));

          // Check if page is unavailable
          const result = await launched.page.evaluate(() => {
            const text = document.body?.innerText ?? "";
            if (text.includes("this page isn't available") || text.includes("this page is not available")) return { unavailable: true, author: "" };
            const ogUrl = document.querySelector<HTMLMetaElement>('meta[property="og:url"]')?.content ?? "";
            const m = ogUrl.match(/instagram\.com\/([^/]+)\//);
            return { unavailable: false, author: m ? m[1].toLowerCase() : "" };
          });

          // Save author or "_unavailable" marker so we don't retry
          const authorValue = result.author || (result.unavailable ? "_unavailable" : "");
          if (authorValue) {
            await fetch(`${BACKEND_URL}/api/state/post-author`, {
              method: "PATCH",
              headers: { "Content-Type": "application/json", Authorization: `Bearer ${currentToken}` },
              body: JSON.stringify({ commentId: doc._id, postAuthor: authorValue }),
            });
            if (result.unavailable) {
              mainWindow?.webContents.send("bot:log", `[backfill] ${doc.postUrl} — page unavailable, marked\n`);
            } else {
              filled++;
              mainWindow?.webContents.send("bot:log", `[backfill] ${filled}/${docs.length} — ${doc.postUrl} → @${result.author}\n`);
            }
          }
        } catch (e) {
          mainWindow?.webContents.send("bot:log", `[backfill] Failed: ${doc.postUrl} — ${(e as Error).message}\n`);
        }
        await new Promise(r => setTimeout(r, 10000));
      }
    } finally {
      await launched.cleanup();
    }

    console.log(`[backfill] Done — filled ${filled}/${docs.length}`);
    mainWindow?.webContents.send("bot:log", `[backfill] Done — filled ${filled}/${docs.length}\n`);
    return { ok: true, filled };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  } finally {
    _backfillRunning = false;
  }
}

ipcMain.handle("backfill:post-authors", () => runPostAuthorBackfill());

// Scrape X trending topics
let _trendingTimer: ReturnType<typeof setTimeout> | null = null;
let _trendingScraping = false;

async function scrapeAndSaveTrending(): Promise<{ ok: boolean; count?: number; error?: string }> {
  if (_trendingScraping || !currentToken) return { ok: false, error: "busy or not logged in" };
  _trendingScraping = true;

  try {
    const defaultBrowser = (process.platform === "linux" || process.platform === "darwin") ? "chrome" : "opera-gx";
    let localProfiles: Record<string, { dir: string; userDataDir: string }> = {};
    let localBrowser = defaultBrowser;
    try {
      const raw = await fs.readFile(localSettingsPath(), "utf8");
      const ls = JSON.parse(raw) as { platformProfiles?: typeof localProfiles; browser?: string };
      localProfiles = ls.platformProfiles ?? {};
      localBrowser = ls.browser ?? defaultBrowser;
    } catch { /* no settings */ }

    const { launchBrowser, scrapeTrending } = await import("../src/x.js");
    const logToRenderer = (msg: string) => {
      mainWindow?.webContents.send("bot:log", {
        ts: Date.now(), level: "info", platform: "system", context: "trending", message: msg,
      });
      console.log(msg);
    };

    let launched;
    try {
      launched = await launchBrowser(
        { headless: await getUserHeadless(), browser: localBrowser as "chrome" | "opera-gx", killRunningBrowserOnStart: false, slowMoMs: 0 },
        localProfiles["x"] ?? null, "trending-"
      );
      const trends = await scrapeTrending(launched.page, logToRenderer);
      if (trends.length) {
        await fetch(`${BACKEND_URL}/api/state/trending-snapshot`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${currentToken}` },
          body: JSON.stringify({ trends }),
        });
        logToRenderer(`[trending] Saved ${trends.length} trending topics`);
      }
      return { ok: true, count: trends.length };
    } finally {
      if (launched) await launched.cleanup();
    }
  } catch (e) {
    console.log(`[trending] Error: ${(e as Error).message}`);
    return { ok: false, error: (e as Error).message };
  } finally {
    _trendingScraping = false;
  }
}

function startTrendingTimer(): void {
  if (_trendingTimer) { clearTimeout(_trendingTimer); _trendingTimer = null; }
  // Fetch config to check interval
  if (!currentToken) return;
  fetch(`${BACKEND_URL}/api/state/app-config`, {
    headers: { Authorization: `Bearer ${currentToken}` },
  }).then(r => r.json()).then((cfg: { trendingRefreshHours?: number }) => {
    const hours = cfg.trendingRefreshHours ?? 0;
    if (hours <= 0) return;
    const ms = hours * 60 * 60 * 1000;
    console.log(`[trending] Timer set: scrape every ${hours}h`);
    const tick = async () => {
      await scrapeAndSaveTrending();
      _trendingTimer = setTimeout(tick, ms);
    };
    // Check if we need to scrape now (last scrape was > hours ago)
    fetch(`${BACKEND_URL}/api/state/trending-latest`, {
      headers: { Authorization: `Bearer ${currentToken}` },
    }).then(r => r.json()).then((snap: { scrapedAt?: string } | null) => {
      const lastScrape = snap?.scrapedAt ? new Date(snap.scrapedAt).getTime() : 0;
      const elapsed = Date.now() - lastScrape;
      if (elapsed >= ms) {
        // Scrape now, then start timer
        console.log("[trending] Last scrape was stale — scraping now");
        void tick();
      } else {
        const remaining = ms - elapsed;
        console.log(`[trending] Next scrape in ${Math.round(remaining / 60000)}min`);
        _trendingTimer = setTimeout(tick, remaining);
      }
    }).catch(() => { _trendingTimer = setTimeout(tick, ms); });
  }).catch(() => {});
}

ipcMain.handle("trending:scrape-now", async () => scrapeAndSaveTrending());

// Refresh follower counts for active campaign
ipcMain.handle("refresh:followers", async (_evt, campaignId: string) => {
  if (!currentToken) return { ok: false, error: "Not logged in" };

  const defaultBrowser = (process.platform === "linux" || process.platform === "darwin") ? "chrome" : "opera-gx";
  let localProfiles: Record<string, { dir: string; userDataDir: string }> = {};
  let localBrowser = defaultBrowser;
  try {
    const raw = await fs.readFile(localSettingsPath(), "utf8");
    const ls = JSON.parse(raw) as { platformProfiles?: typeof localProfiles; browser?: string };
    localProfiles = ls.platformProfiles ?? {};
    localBrowser = ls.browser ?? defaultBrowser;
  } catch { /* no settings */ }

  const cfgRes = await fetch(`${BACKEND_URL}/api/state/app-config`, {
    headers: { Authorization: `Bearer ${currentToken}` },
  });
  const cfg = await cfgRes.json() as { xHandle?: string; instagramHandle?: string; platforms?: { x?: boolean; instagram?: boolean } };

  const result: { ok: boolean; x?: number; instagram?: number; error?: string } = { ok: true };
  const { launchBrowser } = await import("../src/x.js");
  const X = await import("../src/x.js");
  const Instagram = await import("../src/instagram.js");

  if (cfg.platforms?.x && cfg.xHandle) {
    let launched;
    try {
      launched = await launchBrowser(
        { headless: await getUserHeadless(), browser: localBrowser as "chrome" | "opera-gx", killRunningBrowserOnStart: false, slowMoMs: 0 },
        localProfiles["x"] ?? null, "followers-x-"
      );
      const count = await X.getFollowerCount(launched.page, cfg.xHandle);
      if (count !== null) {
        result.x = count;
        await fetch(`${BACKEND_URL}/api/state/follower-snapshot`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${currentToken}` },
          body: JSON.stringify({ campaignId, platform: "x", count }),
        });
      }
    } catch (e) {
      console.log(`[followers] X error: ${(e as Error).message}`);
    } finally {
      if (launched) await launched.cleanup();
    }
  }

  if (cfg.platforms?.instagram && cfg.instagramHandle) {
    let launched;
    try {
      launched = await launchBrowser(
        { headless: await getUserHeadless(), browser: localBrowser as "chrome" | "opera-gx", killRunningBrowserOnStart: false, slowMoMs: 0 },
        localProfiles["instagram"] ?? null, "followers-ig-"
      );
      const count = await Instagram.getFollowerCount(launched.page, cfg.instagramHandle);
      if (count !== null) {
        result.instagram = count;
        await fetch(`${BACKEND_URL}/api/state/follower-snapshot`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${currentToken}` },
          body: JSON.stringify({ campaignId, platform: "instagram", count }),
        });
      }
    } catch (e) {
      console.log(`[followers] Instagram error: ${(e as Error).message}`);
    } finally {
      if (launched) await launched.cleanup();
    }
  }

  return result;
});

// Check + fix follow/bell status for X accounts
ipcMain.handle("check:x-follow-bell", async (_evt, handles: string[]) => {
  if (!currentToken) return { ok: false, error: "Not logged in" };
  if (!handles.length) return { ok: true, results: [] };

  const defaultBrowser = (process.platform === "linux" || process.platform === "darwin") ? "chrome" : "opera-gx";
  let localProfiles: Record<string, { dir: string; userDataDir: string }> = {};
  let localBrowser = defaultBrowser;
  try {
    const raw = await fs.readFile(localSettingsPath(), "utf8");
    const ls = JSON.parse(raw) as { platformProfiles?: typeof localProfiles; browser?: string };
    localProfiles = ls.platformProfiles ?? {};
    localBrowser = ls.browser ?? defaultBrowser;
  } catch { /* no settings */ }

  const { launchBrowser, checkFollowAndBell, followAccount, enableBellNotification } = await import("../src/x.js");

  const results: Array<{ handle: string; followed: boolean; belled: boolean; alreadyOk: boolean; error?: string }> = [];
  let launched;
  try {
    launched = await launchBrowser(
      { headless: await getUserHeadless(), browser: localBrowser as "chrome" | "opera-gx", killRunningBrowserOnStart: false, slowMoMs: 0 },
      localProfiles["x"] ?? null,
      "check-follow-"
    );

    const logToRenderer = (msg: string) => {
      console.log(msg);
      // Write to activity_logs via backend so it streams via WebSocket like all other logs
      fetch(`${BACKEND_URL}/api/state/logs`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${currentToken}` },
        body: JSON.stringify({ level: "info", platform: "system", context: "prepare", message: msg }),
      }).catch(() => {});
    };

    for (let i = 0; i < handles.length; i++) {
      const h = handles[i].replace(/^@/, "");
      try {
        logToRenderer(`[prepare] (${i + 1}/${handles.length}) Checking @${h}...`);
        const status = await checkFollowAndBell(launched.page, h, logToRenderer);

        if (status.following && status.bellOn) {
          logToRenderer(`[prepare] @${h}: already following + bell on ✓`);
          results.push({ handle: h, followed: false, belled: false, alreadyOk: true });
        } else {
          if (!status.following) {
            await followAccount(launched.page, h, logToRenderer);
            await new Promise(r => setTimeout(r, 3000));
          }
          if (!status.bellOn) {
            await enableBellNotification(launched.page, h, logToRenderer);
          }
          logToRenderer(`[prepare] @${h}: ${!status.following ? "followed" : ""}${!status.following && !status.bellOn ? " + " : ""}${!status.bellOn ? "belled" : ""}`);
          results.push({ handle: h, followed: !status.following, belled: !status.bellOn, alreadyOk: false });
        }
      } catch (e) {
        logToRenderer(`[prepare] @${h}: error — ${(e as Error).message}`);
        results.push({ handle: h, followed: false, belled: false, alreadyOk: false, error: (e as Error).message });
      }
      // Wait between accounts
      if (i < handles.length - 1) {
        logToRenderer(`[prepare] Waiting before next account...`);
        await new Promise(r => setTimeout(r, 5000 + Math.random() * 5000));
      }
    }
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  } finally {
    if (launched) await launched.cleanup();
  }

  return { ok: true, results };
});


// Notification monitor IPC stubs — monitor is now built into the bot session.
// Keep handlers registered so renderer doesn't crash calling them.
ipcMain.handle("notification-monitor:start", async () => ({ ok: true }));
ipcMain.handle("notification-monitor:stop", async () => ({ ok: true }));
ipcMain.handle("notification-monitor:isRunning", async () => ({ running: isBotRunning() }));
