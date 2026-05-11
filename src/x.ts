import puppeteer, { type Browser, type Page } from "puppeteer";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs";
import fsPromises from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { humanPause, sleep } from "./util.js";

const execFileAsync = promisify(execFile);

// Skip only pure cache dirs — keep everything else so the profile looks identical
const SKIP_DIRS = new Set(["Cache", "Code Cache", "GPUCache", "DawnCache", "ShaderCache", "Service Worker"]);

/** Recursive copy with skip for locked files */
async function copyProfileDir(src: string, dest: string): Promise<{ skippedCookies: boolean }> {
  let skippedCookies = false;
  const inner = async (s: string, d: string): Promise<void> => {
    await fsPromises.mkdir(d, { recursive: true });
    let entries: fs.Dirent[];
    try { entries = await fsPromises.readdir(s, { withFileTypes: true }); }
    catch { return; }
    await Promise.all(entries.map(async entry => {
      if (SKIP_DIRS.has(entry.name)) return;
      const sp = path.join(s, entry.name);
      const dp = path.join(d, entry.name);
      if (entry.isDirectory()) {
        await inner(sp, dp);
      } else {
        try { await fsPromises.copyFile(sp, dp); }
        catch (e) {
          const code = (e as NodeJS.ErrnoException).code;
          if (code === "EBUSY" || code === "EPERM" || code === "ENOENT") {
            if (entry.name === "Cookies") skippedCookies = true;
            return;
          }
          throw e;
        }
      }
    }));
  };
  await inner(src, dest);
  return { skippedCookies };
}

/** Find the Cookies file in a profile dir — Chrome uses profile/Cookies, Opera GX uses profile/Network/Cookies */
function findCookiesPath(profileDir: string): string | null {
  const direct = path.join(profileDir, "Cookies");
  if (fs.existsSync(direct)) return direct;
  const network = path.join(profileDir, "Network", "Cookies");
  if (fs.existsSync(network)) return network;
  return null;
}

/**
 * Ensure a master profile copy exists for the given browser + profile.
 * Call this during preparation (before any launchBrowser calls) so the user
 * only sees the "close browser" popup once, upfront.
 */
export async function ensureMasterProfile(
  browser: string,
  profileDirectory: string,
  userDataDir: string,
  executablePath?: string,
  force = false,
): Promise<void> {
  const xautoBase = path.join(os.homedir(), ".cache", "xauto-profiles");
  await fsPromises.mkdir(xautoBase, { recursive: true });

  const masterKey = `${browser}-${profileDirectory}`.replace(/[^a-zA-Z0-9_-]/g, "_");
  const masterDir = path.join(xautoBase, `_master-${masterKey}`);
  const masterProfileDir = path.join(masterDir, profileDirectory);
  const masterLockFile = `${masterDir}.lock`;

  // If another process is already creating the master, wait for it (ignore stale locks from dead PIDs)
  const isLockAlive = () => {
    try {
      const pid = parseInt(fs.readFileSync(masterLockFile, "utf8").trim(), 10);
      if (!pid) return false;
      process.kill(pid, 0);
      return true;
    } catch { return false; }
  };
  const waitForLock = async () => {
    const deadline = Date.now() + 120_000;
    while (fs.existsSync(masterLockFile) && isLockAlive() && Date.now() < deadline) {
      await new Promise(r => setTimeout(r, 500));
    }
    if (fs.existsSync(masterLockFile) && !isLockAlive()) {
      try { fs.unlinkSync(masterLockFile); } catch { /* ignore */ }
    }
  };
  await waitForLock();

  const masterHasCookies = () => findCookiesPath(masterProfileDir) !== null;
  if (!force && fs.existsSync(masterDir) && fs.existsSync(masterProfileDir) && masterHasCookies()) {
    console.log("[browser] Master profile already exists — skipping preparation");
    return;
  }
  if (force) {
    console.log("[browser] Force refresh — recopying master profile from main profile");
  }

  // Claim the lock
  try { fs.writeFileSync(masterLockFile, String(process.pid)); } catch { /* ignore */ }
  console.log("[browser] Creating master profile copy from original...");
  await fsPromises.rm(masterDir, { recursive: true, force: true }).catch(() => {});
  await fsPromises.mkdir(masterDir, { recursive: true });

  // Copy Local State
  const localStateSrc = path.join(userDataDir, "Local State");
  if (fs.existsSync(localStateSrc)) {
    await fsPromises.copyFile(localStateSrc, path.join(masterDir, "Local State"));
  }

  const profileSrc = path.join(userDataDir, profileDirectory);
  await fsPromises.mkdir(masterProfileDir, { recursive: true });
  const { skippedCookies } = await copyProfileDir(profileSrc, masterProfileDir);

  // Handle locked cookies on Windows
  if (skippedCookies && process.platform === "win32") {
    console.log("[browser] Cookies locked — asking user to close browser...");
    try {
      const { execSync: execSyncDialog } = await import("node:child_process");
      execSyncDialog(
        `powershell -Command "Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.MessageBox]::Show('Your browser needs to close briefly so we can copy your login session. It will reopen automatically in a few seconds.', 'ReplyDude - Browser Session Copy', 'OK', 'Information')"`,
        { timeout: 60000, windowsHide: true }
      );
    } catch { /* proceed anyway */ }

    // Close browser
    const browserExeName = executablePath ? path.basename(executablePath) : "opera.exe";
    try {
      const { execSync: execSyncKill } = await import("node:child_process");
      execSyncKill(`taskkill /IM "${browserExeName}" /T /F`, { windowsHide: true, timeout: 10000 });
    } catch { /* already closed */ }

    // Retry copying Cookies — check both profile/Cookies (Chrome) and profile/Network/Cookies (Opera GX)
    const cookieLocations: Array<{ src: string; dest: string }> = [];
    for (const sub of ["", "Network"]) {
      for (const f of ["Cookies", "Cookies-journal"]) {
        const s = path.join(profileSrc, sub, f);
        const d = path.join(masterProfileDir, sub, f);
        if (fs.existsSync(s)) cookieLocations.push({ src: s, dest: d });
      }
    }
    console.log(`[browser] Cookie files to copy: ${cookieLocations.map(c => c.src).join(", ")}`);

    let cookiesCopied = false;
    for (let attempt = 1; attempt <= 6 && !cookiesCopied; attempt++) {
      await new Promise(r => setTimeout(r, 4000));
      let allOk = true;
      for (const { src, dest } of cookieLocations) {
        try {
          await fsPromises.mkdir(path.dirname(dest), { recursive: true });
          await fsPromises.copyFile(src, dest);
        } catch {
          if (src.endsWith("Cookies") && !src.endsWith("-journal")) allOk = false;
        }
      }
      if (allOk) {
        cookiesCopied = true;
        console.log(`[browser] Cookies copied on attempt ${attempt}`);
      } else {
        console.log(`[browser] Cookies still locked (attempt ${attempt}/6) — retrying...`);
      }
    }

    // Hard fail if Cookies still couldn't be copied — wipe master, do NOT reopen browser
    if (!cookiesCopied) {
      await fsPromises.rm(masterDir, { recursive: true, force: true }).catch(() => {});
      try { await fsPromises.unlink(masterLockFile); } catch { /* ignore */ }
      throw new Error("[browser] Failed to copy Cookies after 6 attempts — browser may still be running. Please close it fully and try again.");
    }

    // Only reopen browser after copy is fully done
    if (executablePath) {
      try {
        spawn(executablePath, [], { detached: true, windowsHide: false, stdio: "ignore" }).unref();
        console.log("[browser] Browser reopened");
      } catch { /* ignore */ }
    }
  }

  // Verify — Cookies can be in profile/Cookies (Chrome) or profile/Network/Cookies (Opera GX)
  if (!findCookiesPath(masterProfileDir)) {
    await fsPromises.rm(masterDir, { recursive: true, force: true }).catch(() => {});
    try { await fsPromises.unlink(masterLockFile); } catch { /* ignore */ }
    throw new Error("[browser] Master profile copy is incomplete — missing Cookies. Close the browser fully and try again.");
  }

  await fsPromises.utimes(masterDir, new Date(), new Date()).catch(() => {});
  try { await fsPromises.unlink(masterLockFile); } catch { /* ignore */ }
  console.log("[browser] Master profile copy ready");
}

export interface Post {
  id: string;
  url: string;
  text: string;
  datetime?: string | null;
  notifierHandle?: string | null;
}

export interface BrowserHandle {
  browser: Browser;
  page: Page;
  cleanup: () => Promise<void>;
}

export interface PuppeteerConfig {
  headless: boolean;
  browser: "bundled-chromium" | "opera-gx" | "chrome";
  executablePath?: string;
  userDataDir?: string;
  killRunningBrowserOnStart: boolean;
  slowMoMs: number;
}

function defaultOperaGxPaths(): { executablePath: string | undefined; userDataDir: string | undefined } {
  const localAppData = process.env.LOCALAPPDATA;
  const appData = process.env.APPDATA;
  const exe1 = localAppData ? `${localAppData}\\Programs\\Opera GX\\opera.exe` : undefined;
  const exe2 = localAppData ? `${localAppData}\\Programs\\Opera GX\\launcher.exe` : undefined;
  return {
    executablePath:
      (exe1 && fs.existsSync(exe1) ? exe1 : undefined) ??
      (exe2 && fs.existsSync(exe2) ? exe2 : undefined) ??
      exe1 ??
      exe2,
    userDataDir: appData ? `${appData}\\Opera Software\\Opera GX Stable` : undefined,
  };
}

function defaultChromePaths(): { executablePath: string | undefined; userDataDir: string } {
  if (process.platform === "linux") {
    const home = process.env.HOME ?? "";
    // Paired exe+dataDir — pick the first pair where both exist so they're always compatible
    const pairs: Array<{ exe: string; dataDir: string }> = [
      { exe: "/usr/bin/chromium",            dataDir: `${home}/.config/chromium` },
      { exe: "/usr/bin/chromium-browser",    dataDir: `${home}/.config/chromium` },
      { exe: "/snap/bin/chromium",           dataDir: `${home}/.config/chromium` },
      { exe: "/usr/bin/google-chrome-stable",dataDir: `${home}/.config/google-chrome` },
      { exe: "/usr/bin/google-chrome",       dataDir: `${home}/.config/google-chrome` },
      { exe: "/usr/bin/google-chrome-beta",  dataDir: `${home}/.config/google-chrome-beta` },
    ];
    const match = pairs.find(p => fs.existsSync(p.exe) && fs.existsSync(p.dataDir));
    // Fall back to any existing exe if no paired match
    const fallbackExe = pairs.map(p => p.exe).find(fs.existsSync);
    return {
      executablePath: match?.exe ?? fallbackExe,
      userDataDir: match?.dataDir ?? `${home}/.config/chromium`,
    };
  }
  if (process.platform === "darwin") {
    const exe = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
    const home = process.env.HOME ?? "";
    return {
      executablePath: fs.existsSync(exe) ? exe : undefined,
      userDataDir: `${home}/Library/Application Support/Google/Chrome`,
    };
  }
  // Windows — Chrome may be user-installed (LocalAppData) or system-installed (Program Files)
  const localAppData = process.env.LOCALAPPDATA ?? "";
  const progFiles   = process.env.PROGRAMFILES ?? "C:\\Program Files";
  const progFilesX86 = process.env["PROGRAMFILES(X86)"] ?? "C:\\Program Files (x86)";
  const exeCandidates = [
    `${localAppData}\\Google\\Chrome\\Application\\chrome.exe`,
    `${progFiles}\\Google\\Chrome\\Application\\chrome.exe`,
    `${progFilesX86}\\Google\\Chrome\\Application\\chrome.exe`,
  ];
  const foundExe = exeCandidates.find(p => fs.existsSync(p));
  return {
    executablePath: foundExe,
    userDataDir: `${localAppData}\\Google\\Chrome\\User Data`,
  };
}

export function getChromeUserDataDirs(): string[] {
  const home = process.env.HOME ?? process.env.USERPROFILE ?? "";
  if (process.platform === "linux") {
    return [
      `${home}/.config/chromium`,
      `${home}/.config/google-chrome`,
      `${home}/.config/google-chrome-beta`,
      `${home}/.config/google-chrome-unstable`,
    ].filter(fs.existsSync);
  }
  if (process.platform === "darwin") {
    return [
      `${home}/Library/Application Support/Google/Chrome`,
      `${home}/Library/Application Support/Chromium`,
    ].filter(fs.existsSync);
  }
  // Windows
  const local = process.env.LOCALAPPDATA ?? "";
  return [
    `${local}\\Google\\Chrome\\User Data`,
    `${local}\\Chromium\\User Data`,
    `${local}\\Google\\Chrome Beta\\User Data`,
    `${local}\\Google\\Chrome SxS\\User Data`,
  ].filter(fs.existsSync);
}

export function getAvailableBrowsers(): Array<"opera-gx" | "chrome" | "bundled-chromium"> {
  const result: Array<"opera-gx" | "chrome" | "bundled-chromium"> = ["bundled-chromium"];
  const operaExe = defaultOperaGxPaths().executablePath;
  if (operaExe && fs.existsSync(operaExe)) result.unshift("opera-gx");
  const chromeExe = defaultChromePaths().executablePath;
  if (chromeExe && fs.existsSync(chromeExe)) result.unshift("chrome");
  return result;
}

export function getDefaultUserDataDir(browser: "opera-gx" | "chrome" | "bundled-chromium"): string | undefined {
  if (browser === "opera-gx") return defaultOperaGxPaths().userDataDir;
  if (browser === "chrome")   return getChromeUserDataDirs()[0];
  return undefined;
}

function normalizeMaybePlaceholderPath(p: string | undefined): string | undefined {
  const s = String(p ?? "").trim();
  if (!s) return undefined;
  if (s.includes("<YOU>") || s.includes("<you>")) return undefined;
  if (s.includes("C:\\Users\\<")) return undefined;
  return s;
}

async function stealthPage(page: import("puppeteer").Page): Promise<void> {
  const osType = process.platform === "darwin" ? "mac" : process.platform === "win32" ? "win" : "linux";
  await page.evaluateOnNewDocument((os: string) => {
    // OS-specific fingerprint values
    const osConfig = os === "mac" ? {
      platform: "MacIntel",
      uaPlatform: "macOS",
      webglRenderer: "ANGLE (Apple, Apple M1 Pro, OpenGL 4.1)",
      webglVendor: "Google Inc. (Apple)",
    } : os === "win" ? {
      platform: "Win32",
      uaPlatform: "Windows",
      webglRenderer: "ANGLE (NVIDIA, NVIDIA GeForce GTX 1660 SUPER Direct3D11 vs_5_0 ps_5_0, D3D11)",
      webglVendor: "Google Inc. (NVIDIA)",
    } : {
      platform: "Linux x86_64",
      uaPlatform: "Linux",
      webglRenderer: "ANGLE (NVIDIA, NVIDIA GeForce GTX 1660 SUPER, OpenGL 4.5)",
      webglVendor: "Google Inc. (NVIDIA)",
    };

    // ── Core detection flags ──────────────────────────────────────
    Object.defineProperty(navigator, "webdriver", { get: () => false });

    // Remove CDP-injected properties
    // @ts-ignore
    delete window.cdc_adoQpoasnfa76pfcZLmcfl_Array;
    // @ts-ignore
    delete window.cdc_adoQpoasnfa76pfcZLmcfl_Promise;
    // @ts-ignore
    delete window.cdc_adoQpoasnfa76pfcZLmcfl_Symbol;

    // ── Hardware / system fingerprint ─────────────────────────────
    Object.defineProperty(navigator, "hardwareConcurrency", { get: () => 8 });
    Object.defineProperty(navigator, "deviceMemory", { get: () => 8 });
    Object.defineProperty(navigator, "platform", { get: () => osConfig.platform });
    Object.defineProperty(navigator, "languages", { get: () => ["en-US", "en"] });
    Object.defineProperty(navigator, "maxTouchPoints", { get: () => 0 });

    // ── Screen / window geometry ──────────────────────────────────
    Object.defineProperty(screen, "width",       { get: () => 1920 });
    Object.defineProperty(screen, "height",      { get: () => 1080 });
    Object.defineProperty(screen, "availWidth",  { get: () => 1920 });
    Object.defineProperty(screen, "availHeight", { get: () => 1040 });
    Object.defineProperty(screen, "colorDepth",  { get: () => 24 });
    Object.defineProperty(screen, "pixelDepth",  { get: () => 24 });
    Object.defineProperty(window, "devicePixelRatio", { get: () => 1 });
    // Headless Chrome returns 0 for outerWidth/outerHeight
    Object.defineProperty(window, "outerWidth",  { get: () => 1920 });
    Object.defineProperty(window, "outerHeight", { get: () => 1040 });
    Object.defineProperty(window, "innerWidth",  { get: () => 1440 });
    Object.defineProperty(window, "innerHeight", { get: () => 900 });
    Object.defineProperty(window, "screenX",     { get: () => 0 });
    Object.defineProperty(window, "screenY",     { get: () => 0 });

    // ── Plugins ───────────────────────────────────────────────────
    Object.defineProperty(navigator, "plugins", {
      get: () => {
        const makePlugin = (name: string, filename: string, desc: string, mimeType: string, suffixes: string) => {
          const mime = { type: mimeType, suffixes, description: desc } as unknown as MimeType;
          const plugin = { name, filename, description: desc, length: 1, item: () => mime, namedItem: () => mime, [Symbol.iterator]: function*() { yield mime; } } as unknown as Plugin;
          Object.defineProperty(mime, "enabledPlugin", { get: () => plugin });
          return plugin;
        };
        const plugins = [
          makePlugin("PDF Viewer", "internal-pdf-viewer", "Portable Document Format", "application/pdf", "pdf"),
          makePlugin("Chrome PDF Viewer", "internal-pdf-viewer", "Portable Document Format", "application/pdf", "pdf"),
          makePlugin("Chromium PDF Viewer", "internal-pdf-viewer", "Portable Document Format", "application/pdf", "pdf"),
          makePlugin("Microsoft Edge PDF Viewer", "internal-pdf-viewer", "Portable Document Format", "application/pdf", "pdf"),
          makePlugin("WebKit built-in PDF", "internal-pdf-viewer", "Portable Document Format", "application/pdf", "pdf"),
        ];
        return Object.assign(plugins, { length: plugins.length, item: (i: number) => plugins[i] ?? null, namedItem: (n: string) => plugins.find(p => p.name === n) ?? null, refresh: () => {}, [Symbol.iterator]: function*() { yield* plugins; } }) as unknown as PluginArray;
      }
    });

    // ── window.chrome object (missing in headless = instant detection) ──
    // Ensure chrome object has all expected properties (headless may have partial chrome object)
    {
      const chr = ((window as unknown as Record<string, unknown>).chrome ?? {}) as Record<string, unknown>;
      if (!chr.app) chr.app = {
        isInstalled: false,
        InstallState: { DISABLED: "disabled", INSTALLED: "installed", NOT_INSTALLED: "not_installed" },
        RunningState: { CANNOT_RUN: "cannot_run", READY_TO_RUN: "ready_to_run", RUNNING: "running" },
        getDetails: () => null,
        getIsInstalled: () => false,
        installState: () => "not_installed",
        runningState: () => "cannot_run",
      };
      if (!chr.csi) chr.csi = () => ({});
      if (!chr.loadTimes) chr.loadTimes = () => ({
        requestTime: Date.now() / 1000 - 0.5,
        startLoadTime: Date.now() / 1000 - 0.4,
        commitLoadTime: Date.now() / 1000 - 0.3,
        finishDocumentLoadTime: Date.now() / 1000 - 0.1,
        finishLoadTime: Date.now() / 1000,
        firstPaintTime: Date.now() / 1000 - 0.2,
        firstPaintAfterLoadTime: 0,
        navigationType: "Other",
        wasFetchedViaSpdy: false,
        wasNpnNegotiated: true,
        npnNegotiatedProtocol: "h2",
        wasAlternateProtocolAvailable: false,
        connectionInfo: "h2",
      });
      if (!chr.runtime) chr.runtime = {
        OnInstalledReason: { CHROME_UPDATE: "chrome_update", INSTALL: "install", SHARED_MODULE_UPDATE: "shared_module_update", UPDATE: "update" },
        OnRestartRequiredReason: { APP_UPDATE: "app_update", OS_UPDATE: "os_update", PERIODIC: "periodic" },
        PlatformArch: { ARM: "arm", ARM64: "arm64", MIPS: "mips", MIPS64: "mips64", X86_32: "x86-32", X86_64: "x86-64" },
        PlatformNaclArch: { ARM: "arm", MIPS: "mips", MIPS64: "mips64", X86_32: "x86-32", X86_64: "x86-64" },
        PlatformOs: { ANDROID: "android", CROS: "cros", LINUX: "linux", MAC: "mac", OPENBSD: "openbsd", WIN: "win" },
        RequestUpdateCheckStatus: { NO_UPDATE: "no_update", THROTTLED: "throttled", UPDATE_AVAILABLE: "update_available" },
        connect: () => { throw new Error("Could not establish connection."); },
        sendMessage: () => { throw new Error("Could not establish connection."); },
      };
      (window as unknown as Record<string, unknown>).chrome = chr;
    }

    // ── WebGL fingerprint (headless shows "Google SwiftShader" = bot) ──
    // Hook getParameter on both WebGL1 and WebGL2 to spoof GPU info.
    // The debug extension constants may vary, so we intercept getExtension too.
    const spoofWebGL = (proto: { getParameter: (p: number) => unknown; getExtension: (name: string) => unknown }) => {
      const origGetParam = proto.getParameter;
      const origGetExt = proto.getExtension;
      proto.getExtension = function(name: string) {
        const ext = origGetExt.call(this, name);
        if (name === "WEBGL_debug_renderer_info" && ext) {
          // Return a proxy that intercepts the constant values
          return new Proxy(ext as object, {
            get(target, prop) {
              // Store the actual constant values so getParameter can match them
              const val = (target as Record<string | symbol, unknown>)[prop];
              return val;
            }
          });
        }
        return ext;
      };
      proto.getParameter = function(param: number) {
        // Try to get the debug extension to find actual constant values
        try {
          const ext = origGetExt.call(this, "WEBGL_debug_renderer_info") as { UNMASKED_VENDOR_WEBGL: number; UNMASKED_RENDERER_WEBGL: number } | null;
          if (ext) {
            if (param === ext.UNMASKED_VENDOR_WEBGL) return osConfig.webglVendor;
            if (param === ext.UNMASKED_RENDERER_WEBGL) return osConfig.webglRenderer;
          }
        } catch { /* ignore */ }
        // Fallback: check known constant values
        if (param === 0x9245) return osConfig.webglVendor;
        if (param === 0x9246) return osConfig.webglRenderer;
        return origGetParam.call(this, param);
      };
    };
    spoofWebGL(WebGLRenderingContext.prototype as unknown as { getParameter: (p: number) => unknown; getExtension: (name: string) => unknown });
    if (typeof WebGL2RenderingContext !== "undefined") {
      spoofWebGL(WebGL2RenderingContext.prototype as unknown as { getParameter: (p: number) => unknown; getExtension: (name: string) => unknown });
    }

    // ── Network connection ────────────────────────────────────────
    try {
      const conn = (navigator as unknown as { connection?: object }).connection;
      if (conn) {
        Object.defineProperty(conn, "rtt",          { get: () => 100 });
        Object.defineProperty(conn, "downlink",     { get: () => 10 });
        Object.defineProperty(conn, "effectiveType",{ get: () => "4g" });
        Object.defineProperty(conn, "saveData",     { get: () => false });
      }
    } catch { /* ignore */ }

    // ── Permission query spoofing ─────────────────────────────────
    const origQuery = window.navigator.permissions?.query?.bind(window.navigator.permissions);
    if (origQuery) {
      (window.navigator.permissions as unknown as { query: unknown }).query = (params: unknown) => {
        const p = params as { name?: string };
        if (p?.name === "notifications") {
          return Promise.resolve({ state: "prompt", onchange: null } as PermissionStatus);
        }
        return origQuery(params as PermissionDescriptor);
      };
    }

    // ── Protect native function toString() from detection ─────────
    // When we override functions, their toString() leaks "function () { ... }" instead of "[native code]"
    const nativeToString = Function.prototype.toString;
    const spoofedFns = new Set<Function>();
    const origDefineProperty = Object.defineProperty;
    // Patch toString to return native-looking output for spoofed getters
    Function.prototype.toString = function() {
      if (spoofedFns.has(this)) return "function " + (this.name || "") + "() { [native code] }";
      return nativeToString.call(this);
    };
    // Mark toString itself as native
    spoofedFns.add(Function.prototype.toString);

    // Helper to mark getter functions as native-looking
    (window as unknown as Record<string, unknown>).__markNative = (fn: Function) => { spoofedFns.add(fn); };

    // ── iframe contentWindow detection ────────────────────────────
    // Bot detectors create iframes and check if contentWindow has expected props
    try {
      const origCreateElement = document.createElement.bind(document);
      // Ensure iframes get proper contentWindow
      const observer = new MutationObserver((mutations) => {
        for (const mutation of mutations) {
          for (const node of mutation.addedNodes) {
            if ((node as HTMLElement).tagName === "IFRAME") {
              const iframe = node as HTMLIFrameElement;
              try {
                if (iframe.contentWindow) {
                  Object.defineProperty(iframe.contentWindow, "chrome", {
                    get: () => (window as unknown as Record<string, unknown>).chrome,
                    configurable: true,
                  });
                }
              } catch { /* cross-origin, ignore */ }
            }
          }
        }
      });
      observer.observe(document.documentElement, { childList: true, subtree: true });
    } catch { /* ignore */ }

    // ── Battery API (realistic response) ──────────────────────────
    if ("getBattery" in navigator) {
      (navigator as unknown as Record<string, unknown>).getBattery = () =>
        Promise.resolve({
          charging: true,
          chargingTime: 0,
          dischargingTime: Infinity,
          level: 1,
          addEventListener: () => {},
          removeEventListener: () => {},
          dispatchEvent: () => true,
        });
    }

    // ── Media devices (webcam/mic presence) ───────────────────────
    // Real browsers enumerate media devices; headless returns empty
    if (navigator.mediaDevices?.enumerateDevices) {
      const origEnumerate = navigator.mediaDevices.enumerateDevices.bind(navigator.mediaDevices);
      navigator.mediaDevices.enumerateDevices = async () => {
        const devices = await origEnumerate();
        if (devices.length === 0) {
          // Return realistic device list
          return [
            { deviceId: "default", groupId: "default", kind: "audioinput", label: "", toJSON() { return this; } },
            { deviceId: "default", groupId: "default", kind: "videoinput", label: "", toJSON() { return this; } },
            { deviceId: "default", groupId: "default", kind: "audiooutput", label: "", toJSON() { return this; } },
          ] as unknown as MediaDeviceInfo[];
        }
        return devices;
      };
    }

    // ── Error stack trace sanitization ────────────────────────────
    // Remove puppeteer/headless indicators from stack traces via V8's prepareStackTrace hook
    (Error as unknown as Record<string, unknown>).prepareStackTrace = (err: Error, stack: unknown[]) => {
      const str = Error.prototype.toString.call(err) + "\n" + (stack as { toString(): string }[]).map(s => "    at " + s.toString()).join("\n");
      return str.replace(/puppeteer/gi, "chrome-ext").replace(/pptr:/gi, "chrome-ext:").replace(/headless/gi, "");
    };

    // ── CSS prefers-color-scheme and prefers-reduced-motion ───────
    // Headless may not report these correctly; ensure matchMedia works
    const origMatchMedia = window.matchMedia.bind(window);
    window.matchMedia = (query: string) => {
      const result = origMatchMedia(query);
      // Headless may return wrong values for these
      if (query === "(prefers-color-scheme: dark)") {
        return { ...result, matches: false, media: query, addEventListener: result.addEventListener?.bind(result), removeEventListener: result.removeEventListener?.bind(result), addListener: result.addListener?.bind(result), removeListener: result.removeListener?.bind(result), onchange: null, dispatchEvent: result.dispatchEvent?.bind(result) } as MediaQueryList;
      }
      if (query === "(prefers-reduced-motion: reduce)") {
        return { ...result, matches: false, media: query, addEventListener: result.addEventListener?.bind(result), removeEventListener: result.removeEventListener?.bind(result), addListener: result.addListener?.bind(result), removeListener: result.removeListener?.bind(result), onchange: null, dispatchEvent: result.dispatchEvent?.bind(result) } as MediaQueryList;
      }
      return result;
    };
  }, osType);

  // OS-specific user agent and headers
  const ua = osType === "mac"
    ? "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36"
    : osType === "win"
    ? "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36"
    : "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36";

  const platform = osType === "mac" ? '"macOS"' : osType === "win" ? '"Windows"' : '"Linux"';

  await page.setUserAgent(ua);
  await page.setExtraHTTPHeaders({
    "Accept-Language": "en-US,en;q=0.9",
    "sec-ch-ua": '"Chromium";v="138", "Google Chrome";v="138", "Not.A/Brand";v="99"',
    "sec-ch-ua-mobile": "?0",
    "sec-ch-ua-platform": platform,
  });
}

export async function launchBrowser(
  {
    headless,
    browser,
    executablePath,
    userDataDir,
    killRunningBrowserOnStart,
    slowMoMs,
  }: PuppeteerConfig,
  profile: { dir: string; userDataDir: string } | null = null,
  profileCopyPrefix: string = "run-",
): Promise<BrowserHandle> {
  const browserDefaults =
    browser === "opera-gx" ? defaultOperaGxPaths() :
    browser === "chrome"   ? defaultChromePaths() :
    { executablePath: undefined, userDataDir: undefined };

  const resolvedExecutablePath =
    normalizeMaybePlaceholderPath(executablePath) ?? browserDefaults.executablePath;
  const resolvedUserDataDir =
    profile?.userDataDir ||
    normalizeMaybePlaceholderPath(userDataDir) ||
    browserDefaults.userDataDir;

  const profileDirectory = profile?.dir ?? "Default";
  const useProfile = browser !== "bundled-chromium" && Boolean(resolvedUserDataDir);

  const launchArgs = [
    "--no-default-browser-check",
    "--disable-features=TranslateUI",
    "--lang=en-US",
    "--disable-blink-features=AutomationControlled",
    // Force ANGLE GL backend to avoid SwiftShader (headless GPU fingerprint tell)
    "--use-gl=angle",
    "--use-angle=default",
    // Required for running Chrome inside Docker containers
    ...(process.env.XAUTO_HEADLESS === "true" ? [
      "--no-sandbox",
      "--disable-setuid-sandbox",
      "--disable-dev-shm-usage",
    ] : []),
  ];

  if (useProfile) {
    launchArgs.push(`--profile-directory=${profileDirectory || "Default"}`);
  }

  if (killRunningBrowserOnStart) {
    try {
      if (process.platform === "win32") {
        const imgName = browser === "opera-gx" ? "opera.exe" : "chrome.exe";
        await execFileAsync("taskkill", ["/IM", imgName, "/T", "/F"], { windowsHide: true });
      } else {
        const procName = browser === "opera-gx" ? "opera" : "chrome";
        await execFileAsync("pkill", ["-f", procName]);
      }
    } catch {
      // ignore — browser may not be running
    }
  }

  let browserInstance: Browser | undefined;

  console.log(`[browser] exe=${resolvedExecutablePath} dataDir=${resolvedUserDataDir} profile=${profileDirectory}`);

  // Remove puppeteer's default args that break cookie decryption and expose automation
  const ignoreDefaultArgs = ["--enable-automation", "--password-store=basic", "--use-mock-keychain"];

  if (!useProfile || !resolvedUserDataDir) {
    // No profile to copy (bundled-chromium) — launch directly
    browserInstance = await puppeteer.launch({
      headless,
      executablePath: resolvedExecutablePath,
      slowMo: slowMoMs,
      args: launchArgs,
      ignoreDefaultArgs,
      protocolTimeout: 120_000,
    });
    const page = await browserInstance.newPage();
    await stealthPage(page);
    await page.setViewport({ width: 1440, height: 900 });
    const cleanup = async () => { try { await browserInstance!.close(); } catch { /* ignore */ } };
    return { browser: browserInstance, page, cleanup };
  }

  // Always copy the profile — never use the original directly
  console.log("[browser] Copying profile to run with a clean copy...");

  const xautoBase = path.join(os.homedir(), ".cache", "xauto-profiles");
  await fsPromises.mkdir(xautoBase, { recursive: true });

  // Ensure master profile exists (created during preparation, but fallback here just in case)
  await ensureMasterProfile(browser, profileDirectory, resolvedUserDataDir!, resolvedExecutablePath);

  const masterKey = `${browser}-${profileDirectory}`.replace(/[^a-zA-Z0-9_-]/g, "_");
  const masterDir = path.join(xautoBase, `_master-${masterKey}`);
  const masterProfileDir = path.join(masterDir, profileDirectory);

  // ── Per-caller copy: copy from master (never locked) ──
  const profilePrefix = profileCopyPrefix;
  try {
    const entries = await fsPromises.readdir(xautoBase);
    await Promise.all(
      entries
        .filter(e => e.startsWith(profilePrefix))
        .map(e => fsPromises.rm(path.join(xautoBase, e), { recursive: true, force: true }).catch(() => {}))
    );
  } catch { /* ignore */ }
  const tmpDataDir = await fsPromises.mkdtemp(path.join(xautoBase, profilePrefix));
  try {
    // Copy from master (no locked files)
    const localStateMaster = path.join(masterDir, "Local State");
    if (fs.existsSync(localStateMaster)) {
      await fsPromises.copyFile(localStateMaster, path.join(tmpDataDir, "Local State"));
    }
    const profileDest = path.join(tmpDataDir, profileDirectory);
    await copyProfileDir(masterProfileDir, profileDest);

    browserInstance = await puppeteer.launch({
      headless,
      executablePath: resolvedExecutablePath,
      userDataDir: tmpDataDir,
      slowMo: slowMoMs,
      args: [
        ...launchArgs,
        "--no-first-run",
        "--disable-sync",
        "--disable-background-networking",
        "--disable-session-crashed-bubble",
      ],
      ignoreDefaultArgs,
      protocolTimeout: 120_000,
    });

    const page = await browserInstance.newPage();
    await stealthPage(page);
    await page.setViewport({ width: 1440, height: 900 });
    const cleanup = async () => {
      try { await browserInstance!.close(); } catch { /* ignore */ }
      try { await fsPromises.rm(tmpDataDir, { recursive: true, force: true }); } catch { /* ignore */ }
    };
    return { browser: browserInstance, page, cleanup };
  } catch (err) {
    await fsPromises.rm(tmpDataDir, { recursive: true, force: true }).catch(() => {});
    throw err;
  }
}

// Server-mode browser launch: no profile, no user data dir.
// Sets cookies directly on the page after launch so the bot is authenticated.
export async function launchBrowserWithCookies(
  cookies: Record<string, unknown>[],
  headless: boolean = true,
  localStorage?: Record<string, string>,
  sessionStorage?: Record<string, string>,
): Promise<BrowserHandle> {
  const launchArgs = [
    "--no-default-browser-check",
    "--disable-features=TranslateUI",
    "--lang=en-US",
    "--disable-blink-features=AutomationControlled",
    "--no-sandbox",
    "--disable-setuid-sandbox",
    "--disable-dev-shm-usage",
    "--disable-gpu",
  ];
  const ignoreDefaultArgs = ["--enable-automation", "--password-store=basic", "--use-mock-keychain"];

  const browserInstance = await puppeteer.launch({
    headless,
    args: launchArgs,
    ignoreDefaultArgs,
    protocolTimeout: 120_000,
  });

  const page = await browserInstance.newPage();
  await stealthPage(page);
  await page.setViewport({ width: 1440, height: 900 });

  // Set cookies so the session is authenticated without a profile
  if (cookies.length) {
    await page.setCookie(...(cookies as unknown as Parameters<typeof page.setCookie>));
  }

  // Inject localStorage + sessionStorage — requires navigating to the domain first
  if ((localStorage && Object.keys(localStorage).length) || (sessionStorage && Object.keys(sessionStorage).length)) {
    await page.goto("https://x.com", { waitUntil: "domcontentloaded", timeout: 30000 }).catch(() => {});
    await page.evaluate((ls, ss) => {
      if (ls) for (const [k, v] of Object.entries(ls)) { try { window.localStorage.setItem(k, v); } catch { /* ignore */ } }
      if (ss) for (const [k, v] of Object.entries(ss)) { try { window.sessionStorage.setItem(k, v); } catch { /* ignore */ } }
    }, localStorage ?? {}, sessionStorage ?? {});
  }

  const cleanup = async () => { try { await browserInstance.close(); } catch { /* ignore */ } };
  return { browser: browserInstance, page, cleanup };
}

export async function isLoggedIn(page: Page): Promise<boolean> {
  const url = page.url();
  if (url.includes("/login") || url.includes("/i/flow/login")) return false;
  // If we landed on /home, we're definitely logged in
  if (url.includes("/home")) return true;
  const loggedIn = await page.evaluate(() => {
    const hasCompose =
      !!document.querySelector('a[aria-label="Post"]') ||
      !!document.querySelector('a[aria-label="Tweet"]') ||
      !!document.querySelector('a[data-testid="SideNav_NewTweet_Button"]') ||
      !!document.querySelector('[data-testid="SideNav_NewTweet_Button"]');
    const hasHome =
      !!document.querySelector('a[aria-label="Home"]') ||
      !!document.querySelector('a[href="/home"]') ||
      !!document.querySelector('[data-testid="AppTabBar_Home_Link"]');
    const hasNav =
      !!document.querySelector('[data-testid="primaryColumn"]') ||
      !!document.querySelector('nav[aria-label="Primary"]') ||
      !!document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]');
    const hasLoginWall =
      !!document.querySelector('[data-testid="loginButton"]') ||
      !!document.querySelector('[data-testid="signupButton"]') ||
      !!document.querySelector('a[href="/login"]');
    return (hasCompose || hasHome || hasNav) && !hasLoginWall;
  });
  return Boolean(loggedIn);
}

/** Delete all master profile copies so next launch gets fresh cookies */
export function invalidateMasterProfiles(): void {
  const xautoBase = path.join(os.homedir(), ".cache", "xauto-profiles");
  try {
    const entries = fs.readdirSync(xautoBase);
    for (const e of entries) {
      if (e.startsWith("_master-")) {
        fs.rmSync(path.join(xautoBase, e), { recursive: true, force: true });
        console.log(`[browser] Invalidated master profile: ${e}`);
      }
    }
  } catch { /* ignore */ }
}

export class NotLoggedInError extends Error {
  constructor(public readonly platform: "x" | "instagram") {
    super(`Not logged in to ${platform}`);
    this.name = "NotLoggedInError";
  }
}

export async function ensureLoggedIn(page: Page): Promise<void> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await page.goto("https://x.com/home", { waitUntil: "domcontentloaded", timeout: 60000 });
      break;
    } catch {
      if (attempt === 1) throw new Error("X navigation timed out after retries");
      console.log("[x] Navigation timeout, retrying...");
      await humanPause(3000, 5000);
    }
  }
  await humanPause(2000, 3500);
  if (await isLoggedIn(page)) return;
  // One retry — X sometimes takes a moment to hydrate
  await humanPause(2500, 4000);
  if (await isLoggedIn(page)) return;
  throw new NotLoggedInError("x");
}

/** Navigate to a profile by searching for it — looks more natural than direct URL */
async function navigateToProfileViaSearch(page: Page, handle: string, logFn?: (msg: string) => void): Promise<void> {
  const log = logFn ?? ((msg: string) => console.log(msg));

  // Go to home first
  log(`[prepare] Going to X home...`);
  await page.goto("https://x.com/home", { waitUntil: "domcontentloaded", timeout: 30000 });
  await humanPause(2000, 3000);

  // Click search
  log(`[prepare] Clicking search...`);
  const searchLink = await page.$('a[href="/explore"], a[aria-label="Search and explore"], a[data-testid="AppTabBar_Explore_Link"]');
  if (searchLink) {
    await searchLink.click();
    await humanPause(1500, 2500);
  } else {
    await page.goto("https://x.com/search", { waitUntil: "domcontentloaded", timeout: 15000 });
    await humanPause(1500, 2500);
  }

  // Type in search box
  log(`[prepare] Searching for @${handle}...`);
  const searchInput = await page.$('input[aria-label="Search query"], input[data-testid="SearchBox_Search_Input"]');
  if (searchInput) {
    await searchInput.click();
    await humanPause(300, 600);
    await searchInput.type(`@${handle}`, { delay: 50 + Math.random() * 80 });
    await humanPause(1500, 2500);

    // Press Enter to search
    await page.keyboard.press("Enter");
    await humanPause(2000, 3000);

    // Click "People" tab to find the account
    const tabs = await page.$$('[role="tab"]');
    for (const tab of tabs) {
      const text = await tab.evaluate(el => el.textContent?.toLowerCase() ?? "");
      if (text.includes("people")) { await tab.click(); break; }
    }
    await humanPause(1500, 2500);

    // Click on the first result that matches the handle
    log(`[prepare] Looking for @${handle} in results...`);
    const clicked = await page.evaluate((h) => {
      const links = Array.from(document.querySelectorAll('a[role="link"]'));
      const match = links.find(a => {
        const href = a.getAttribute("href") ?? "";
        return href.toLowerCase() === `/${h.toLowerCase()}`;
      });
      if (match) { (match as HTMLElement).click(); return true; }
      return false;
    }, handle);

    if (clicked) {
      await humanPause(2000, 3000);
      log(`[prepare] On @${handle}'s profile`);
      return;
    }
  }

  // Fallback: direct navigation if search failed
  log(`[prepare] Search fallback — navigating directly to @${handle}`);
  await page.goto(`https://x.com/${handle}`, { waitUntil: "domcontentloaded", timeout: 30000 });
  await humanPause(2000, 3000);
}

/** Check if we follow an account and have bell notifications enabled */
export async function checkFollowAndBell(page: Page, handle: string, logFn?: (msg: string) => void): Promise<{ following: boolean; bellOn: boolean }> {
  const log = logFn ?? ((msg: string) => console.log(msg));

  await navigateToProfileViaSearch(page, handle, logFn);

  // Scroll around the profile to look natural (5-15 seconds)
  log(`[prepare] Scrolling @${handle}'s profile...`);
  const scrollDuration = 5000 + Math.random() * 10000;
  const scrollEnd = Date.now() + scrollDuration;
  while (Date.now() < scrollEnd) {
    await page.mouse.wheel({ deltaY: 150 + Math.random() * 350 });
    await humanPause(1500, 3500);
  }

  // Scroll back up to see the follow/bell buttons
  await page.mouse.wheel({ deltaY: -2000 });
  await humanPause(1000, 1500);

  const result = await page.evaluate(() => {
    const unfollowBtn = document.querySelector('[data-testid$="-unfollow"]');
    const followBtn = document.querySelector('[data-testid$="-follow"]:not([data-testid$="-unfollow"])');
    const following = Boolean(unfollowBtn) && !followBtn;

    const bellOnBtn = document.querySelector('[aria-label="Turn off post notifications"]');
    const bellOffBtn = document.querySelector('[aria-label="Turn on post notifications"]');
    const bellOn = Boolean(bellOnBtn);

    // Collect all data-testid values for debug
    const testIds = Array.from(document.querySelectorAll('[data-testid]'))
      .map(el => el.getAttribute("data-testid"))
      .filter(t => t && (t.includes("follow") || t.includes("Follow")));
    const bellLabels = Array.from(document.querySelectorAll('[aria-label]'))
      .map(el => el.getAttribute("aria-label"))
      .filter(l => l && l.toLowerCase().includes("notif"));

    return {
      following,
      bellOn,
      debug: `follow=${unfollowBtn ? "unfollow" : followBtn ? "follow" : "neither"} bell=${bellOnBtn ? "on" : bellOffBtn ? "off" : "not-found"} testIds=[${testIds.join(",")}] bellLabels=[${bellLabels.join(",")}]`,
    };
  });

  log(`[prepare] @${handle}: ${result.debug} → following=${result.following}, bellOn=${result.bellOn}`);
  return { following: result.following, bellOn: result.bellOn };
}

/** Follow an account — clicks the Follow button */
export async function followAccount(page: Page, handle: string, logFn?: (msg: string) => void): Promise<void> {
  const log = logFn ?? ((msg: string) => console.log(msg));
  log(`[prepare] Following @${handle}...`);
  const clicked = await page.evaluate(() => {
    const btn = document.querySelector('[data-testid$="-follow"]:not([data-testid$="-unfollow"])') as HTMLElement | null;
    if (btn) { btn.click(); return true; }
    return false;
  });
  if (clicked) {
    log(`[prepare] Clicked follow for @${handle}`);
    await humanPause(2000, 3000);
  } else {
    log(`[prepare] Follow button not found for @${handle}`);
  }
}

/** Turn on bell notifications — just clicks the bell button */
export async function enableBellNotification(page: Page, handle: string, logFn?: (msg: string) => void): Promise<void> {
  const log = logFn ?? ((msg: string) => console.log(msg));
  log(`[prepare] Enabling bell for @${handle}...`);
  const clicked = await page.evaluate(() => {
    const btn = document.querySelector('[aria-label="Turn on post notifications"]') as HTMLElement | null;
    if (btn) { btn.click(); return true; }
    return false;
  });
  if (clicked) {
    log(`[prepare] Clicked bell for @${handle}`);
    await humanPause(1500, 2500);
  } else {
    log(`[prepare] Bell button not found for @${handle}`);
  }
}

/** Scrape trending topics from X explore page */
export async function scrapeTrending(page: Page, logFn?: (msg: string) => void): Promise<Array<{ term: string; position: number }>> {
  const log = logFn ?? ((msg: string) => console.log(msg));

  // Step 1: Go to trending page
  log("[trending] Going to X trending page...");
  await page.goto("https://x.com/explore/tabs/trending", { waitUntil: "domcontentloaded", timeout: 30000 });
  await humanPause(2000, 3000);

  // Step 2: Click settings icon
  log("[trending] Opening explore settings...");
  const settingsBtn = await page.$('a[data-testid="settingsAppBar"], a[href="/settings/explore"]');
  if (settingsBtn) {
    await settingsBtn.click();
    await humanPause(1500, 2500);
  } else {
    log("[trending] Settings button not found — skipping configuration");
  }

  // Step 3: Uncheck all checkboxes if checked
  if (settingsBtn) {
    log("[trending] Configuring explore settings...");
    const checkboxes = await page.$$('input[type="checkbox"]');
    for (const cb of checkboxes) {
      const isChecked = await cb.evaluate(el => (el as HTMLInputElement).checked);
      if (isChecked) {
        await cb.click();
        await humanPause(500, 1000);
      }
    }
    await humanPause(1000, 1500);

    // Step 4: Click "Explore locations"
    log("[trending] Opening location picker...");
    const exploreLocations = await page.$('a[data-testid="exploreLocations"], a[href="/settings/explore/location"]');
    if (exploreLocations) {
      await exploreLocations.click();
      await humanPause(1500, 2500);

      // Step 5: Search for "United States"
      log("[trending] Searching for United States...");
      const locationSearch = await page.$('input[data-testid="locationSearchBox"]');
      if (locationSearch) {
        await locationSearch.click();
        await humanPause(300, 500);
        await locationSearch.type("United States", { delay: 40 + Math.random() * 60 });
        await humanPause(1500, 2500);

        // Step 6: Click United States from results
        const clicked = await page.evaluate(() => {
          const btns = Array.from(document.querySelectorAll('button[role="button"]'));
          const us = btns.find(b => b.textContent?.trim() === "United States");
          if (us) { (us as HTMLElement).click(); return true; }
          return false;
        });
        if (clicked) {
          log("[trending] Selected United States");
          await humanPause(1500, 2000);
        } else {
          log("[trending] Could not find United States in results");
        }
      }

      // Step 7: Go back / close modal
      const backBtn = await page.$('[data-testid="app-bar-back"]');
      if (backBtn) {
        await backBtn.click();
        await humanPause(1000, 1500);
      }
    }

    // Close settings modal
    const closeBtn = await page.$('[data-testid="app-bar-close"]');
    if (closeBtn) {
      await closeBtn.click();
      await humanPause(1000, 1500);
    }
  }

  // Step 8: Navigate back to trending page to get results
  log("[trending] Loading trending topics...");
  await page.goto("https://x.com/explore/tabs/trending", { waitUntil: "domcontentloaded", timeout: 30000 });
  await humanPause(3000, 5000);

  // Scroll a bit to load more trends
  for (let i = 0; i < 3; i++) {
    await page.mouse.wheel({ deltaY: 500 });
    await humanPause(1000, 2000);
  }

  // Step 9: Scrape trending topics — each trend has data-testid="trend"
  log("[trending] Scraping trending topics...");

  const trends = await page.evaluate(() => {
    const results: Array<{ term: string; position: number }> = [];
    const trendElements = Array.from(document.querySelectorAll('[data-testid="trend"]'));
    let pos = 0;
    for (const trend of trendElements) {
      // Each trend has direct child divs inside a container div[id].
      // We need to find the div whose text is the trend name.
      // The category row ALWAYS contains "·" — the trend name row NEVER does.
      // The "Trending with" row ALWAYS starts with "Trending with".
      // The caret button row contains an SVG.
      const container = trend.querySelector('[id]');
      if (!container) continue;
      const divs = Array.from(container.querySelectorAll(':scope > div'));
      let term = "";
      for (const div of divs) {
        const text = div.textContent?.trim() ?? "";
        if (!text) continue;
        if (text.includes("·")) continue;                    // category row: "1 · Sports · Trending"
        if (/^trending with/i.test(text)) continue;          // "Trending with CM Punk, Roman"
        if (div.querySelector('svg, button')) continue;      // caret/more button row
        if (/^\d+$/.test(text)) continue;                    // standalone number
        // This is the trend name
        term = text;
        break;
      }
      if (term) {
        pos++;
        results.push({ term, position: pos });
      }
    }
    return results;
  });

  log(`[trending] Found ${trends.length} trending topics`);
  return trends;
}

/** Scrape follower count from own profile */
export async function getFollowerCount(page: Page, handle: string): Promise<number | null> {
  try {
    await page.goto(`https://x.com/${handle}`, { waitUntil: "domcontentloaded", timeout: 15000 });
    await humanPause(2000, 3000);
    // Wait for profile to render
    try { await page.waitForSelector('a[href$="/verified_followers"], a[href$="/followers"]', { timeout: 10000 }); } catch { /* might not exist */ }
    await humanPause(500, 1000);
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

      // Look for the followers link — href ends with /verified_followers or /followers
      const links = Array.from(document.querySelectorAll('a[href$="/verified_followers"], a[href$="/followers"]'));
      for (const link of links) {
        const text = link.textContent?.trim() ?? "";
        const match = text.match(/([\d,.]+[KMB]?)\s*Follower/i);
        if (match) return parseNum(match[1]);
      }
      // Fallback: check meta description (works even logged out sometimes)
      const meta = document.querySelector<HTMLMetaElement>('meta[name="description"]')?.content ?? "";
      const metaMatch = meta.match(/([\d,.]+[KMB]?)\s*Follower/i);
      if (metaMatch) return parseNum(metaMatch[1]);

      // Debug: log what we found
      console.log("[getFollowerCount] links found:", links.length, links.map(l => `${l.getAttribute("href")} → "${l.textContent?.trim()}"`));
      console.log("[getFollowerCount] meta:", meta.slice(0, 200));
      console.log("[getFollowerCount] url:", window.location.href);
      return null;
    });
    return count;
  } catch {
    return null;
  }
}

export async function getNewestPostForHandle(page: Page, handle: string): Promise<Post | null> {
  const profileUrl = `https://x.com/${handle}`;
  await page.goto(profileUrl, { waitUntil: "domcontentloaded", timeout: 30000 });
  await humanPause(900, 1600);

  await page.mouse.wheel({ deltaY: 300 });
  await humanPause(500, 900);

  await page.waitForSelector("article", { timeout: 30000 });

  const post = await page.evaluate(() => {
    const articles = Array.from(document.querySelectorAll("article"));

    for (const article of articles) {
      // Skip pinned posts and reposts/retweets
      const cell = article.closest('[data-testid="cellInnerDiv"]') ?? article.parentElement;
      const socialCtx = cell?.querySelector('[data-testid="socialContext"]');
      const ctxText = socialCtx?.textContent ?? "";
      if (/pinned/i.test(ctxText)) continue;
      if (/reposted/i.test(ctxText)) continue;

      const links = Array.from(article.querySelectorAll('a[href*="/status/"]'));
      const link = links
        .map((a) => a.getAttribute("href"))
        .find((href) => href && /\/status\/\d+/.test(href) && !href.includes("/analytics"));
      if (!link) continue;

      const match = link.match(/\/status\/(\d+)/);
      const id = match?.[1] ?? null;
      const url = link.startsWith("http") ? link : `https://x.com${link}`;
      const text = article.innerText || "";

      return { id, url, text };
    }

    return null;
  });

  if (!post?.id || !post?.url) return null;

  console.log(`[x] getNewestPostForHandle: ${post.url}`);
  return post as Post;
}

export async function replyToPost(page: Page, postUrl: string, replyText: string): Promise<{ commentUrl?: string }> {
  await page.goto(postUrl, { waitUntil: "domcontentloaded", timeout: 30000 });
  await humanPause(900, 1600);

  await page.waitForSelector("article", { timeout: 30000 });
  await humanPause(500, 900);


  const clicked = await page.evaluate((url) => {
    // Find the article for the specific tweet we want to reply to.
    // Navigating to /user/status/ID shows the thread — the first article is
    // often a parent tweet, so we must target the focal tweet by its status ID.
    const statusId = url.match(/\/status\/(\d+)/)?.[1] ?? "";
    const articles = Array.from(document.querySelectorAll("article"));
    let targetArticle: Element | null = null;
    if (statusId) {
      for (const a of articles) {
        const timeAnchor = a.querySelector<HTMLAnchorElement>("a[href*='/status/'] > time")?.closest("a");
        if (timeAnchor?.getAttribute("href")?.includes(`/status/${statusId}`)) {
          targetArticle = a;
          break;
        }
      }
    }
    if (!targetArticle) targetArticle = articles[0] ?? null;
    if (!targetArticle) return false;
    const btn =
      targetArticle.querySelector('button[data-testid="reply"]') ||
      targetArticle.querySelector('button[aria-label="Reply"]');
    if (!btn) return false;
    (btn as HTMLElement).click();
    return true;
  }, postUrl);
  if (!clicked) throw new Error("Could not find reply button");

  await humanPause(900, 1400);

  const textboxSelector = 'div[role="dialog"] div[role="textbox"], div[role="textbox"][data-testid="tweetTextarea_0"]';
  await page.waitForSelector(textboxSelector, { timeout: 30000 });
  const textbox = await page.$(textboxSelector);
  if (!textbox) throw new Error("Could not find reply textbox");
  await textbox.click();
  await humanPause(250, 600);

  for (const ch of replyText) {
    await page.keyboard.type(ch, { delay: Math.floor(20 + Math.random() * 80) });
    if (Math.random() < 0.02) await sleep(250 + Math.random() * 500);
  }
  await humanPause(500, 900);

  // Wait for the send button to be enabled (not just present — button starts disabled until text registers)
  await page.waitForFunction(() => {
    const btn = document.querySelector<HTMLButtonElement>(
      '[data-testid="tweetButton"]:not([disabled]), [data-testid="tweetButtonInline"]:not([disabled])'
    );
    return btn !== null && !btn.disabled;
  }, { timeout: 15000 });

  // Click send
  const sent = await page.evaluate(() => {
    const btn = document.querySelector<HTMLButtonElement>(
      '[data-testid="tweetButton"]:not([disabled]), [data-testid="tweetButtonInline"]:not([disabled])'
    );
    if (!btn) return false;
    btn.click();
    return true;
  });
  if (!sent) throw new Error("Could not find enabled send button");

  // Wait 5-10s then check if compose is still open (URL contains /compose/)
  await sleep(5000 + Math.random() * 5000);

  if (page.url().includes("/compose/")) {
    const err = new Error("Compose did not close after clicking send — reply may not have been submitted") as Error & { screenshotBase64?: string; screenshotError?: string };
    try {
      const shot = await page.screenshot({ encoding: "base64" });
      err.screenshotBase64 = typeof shot === "string" ? shot : Buffer.from(shot).toString("base64");
    } catch (se) {
      err.screenshotError = String((se as Error).message ?? se);
    }
    throw err;
  }

  await humanPause(800, 1400);

  // Try to find the URL of our just-posted reply (it should now appear in the thread)
  const commentUrl = await page.evaluate((needle) => {
    const articles = Array.from(document.querySelectorAll("article"));
    // Search from the bottom — our new reply is the most recent
    for (let i = articles.length - 1; i >= 1; i--) {
      const text = (articles[i].querySelector("[data-testid='tweetText']")?.textContent ?? "").trim().toLowerCase();
      if (needle && text.includes(needle)) {
        const timeLink = articles[i].querySelector<HTMLAnchorElement>("a[href*='/status/'] > time")?.closest("a");
        const href = timeLink?.getAttribute("href");
        if (href) return `https://x.com${href}`;
      }
    }
    return null;
  }, replyText.trim().toLowerCase().slice(0, 60)).catch(() => null);

  return { commentUrl: commentUrl ?? undefined };
}

export async function getMyHandle(page: Page): Promise<string | null> {
  try {
    const handle = await page.evaluate(() => {
      // X stores the current user's handle in various places
      const el = document.querySelector('a[data-testid="AppTabBar_Profile_Link"]');
      if (el) {
        const href = el.getAttribute("href");
        if (href && href.startsWith("/")) return href.slice(1).split("/")[0];
      }
      return null;
    });
    return handle ?? null;
  } catch {
    return null;
  }
}

// Checks the currently loaded tweet page to see if our handle already replied
// to the specific mention tweet (identified by mentionStatusId).
// Only articles that appear AFTER the mention tweet are checked — this avoids
// false positives where our original comment is a parent tweet in the thread.
// Returns the matching tweet text snippet if our reply is found, null otherwise.
export async function hasOurReplyInThread(page: Page, myHandle: string, mentionStatusId: string): Promise<string | null> {
  const handle = myHandle.replace(/^@/, "").toLowerCase();
  return page.evaluate((handle, mentionId) => {
    const articles = Array.from(document.querySelectorAll("article"));
    let mentionIndex = -1;
    for (let i = 0; i < articles.length; i++) {
      const timeAnchor = articles[i].querySelector<HTMLAnchorElement>("a[href*='/status/'] > time")?.closest("a");
      const href = timeAnchor?.getAttribute("href") ?? "";
      if (href.includes(`/status/${mentionId}`)) { mentionIndex = i; break; }
    }
    if (mentionIndex < 0) return null;

    // Collect all replies after the mention tweet, remembering the last one.
    // Only consider it "already replied" if OUR reply is the last one in the thread.
    // If someone replied after us, we should reply again.
    let ourReplyText: string | null = null;
    let lastArticleIsOurs = false;
    for (let i = mentionIndex + 1; i < articles.length; i++) {
      const timeAnchor = articles[i].querySelector<HTMLAnchorElement>("a[href*='/status/'] > time")?.closest("a");
      const href = timeAnchor?.getAttribute("href") ?? "";
      const articleHandle = href.match(/^\/([^/]+)\/status\//)?.[1]?.toLowerCase();
      if (!articleHandle) continue;
      if (articleHandle === handle) {
        const text = (articles[i].querySelector<HTMLElement>("[lang], [data-testid='tweetText']"))?.innerText?.trim() ?? "";
        ourReplyText = text.slice(0, 120) || `@${handle} tweet found`;
        lastArticleIsOurs = true;
      } else {
        lastArticleIsOurs = false;
      }
    }
    return lastArticleIsOurs ? ourReplyText : null;
  }, handle, mentionStatusId);
}

// Extracts the conversation thread from the currently loaded tweet page.
// Returns lines like "handle: tweet text" and the handle of the last speaker.
export async function getThreadContext(page: Page): Promise<{ threadText: string; lastAuthor: string | null; firstAuthor: string | null }> {
  const result = await page.evaluate(() => {
    const articles = Array.from(document.querySelectorAll("article"));
    const lines: string[] = [];
    for (const article of articles) {
      // Author: get handle from the tweet's timestamp link href (/{author}/status/{id})
      const timeAnchor = article.querySelector<HTMLAnchorElement>('a[href*="/status/"] > time')?.closest("a");
      const href = timeAnchor?.getAttribute("href") ?? "";
      const authorMatch = href.match(/^\/([^/]+)\/status\//);
      const author = authorMatch?.[1] ?? null;
      if (!author) continue;

      // Text: innerText of the tweet, first line only (strip metadata noise)
      const tweetTextEl = article.querySelector<HTMLElement>('[data-testid="tweetText"]');
      const text = tweetTextEl?.innerText?.trim() ?? "";
      if (!text) continue;

      lines.push(`${author}: ${text}`);
    }
    const firstAuthor = lines.length > 0 ? (lines[0].split(":")[0] ?? null) : null;
    const lastAuthor = lines.length > 0 ? (lines[lines.length - 1].split(":")[0] ?? null) : null;
    return { threadText: lines.join("\n"), lastAuthor, firstAuthor };
  });
  return result;
}

// Full mention context flow shared between bot and debug runner:
// waits for content, reads thread context UP TO the mention tweet (not replies after it),
// then checks if our reply is already the last one.
export async function getMentionContext(
  page: Page,
  myHandle: string,
  mentionId: string,
): Promise<{ threadText: string; alreadyReplied: string | null; lastAuthor: string | null }> {
  // Wait for tweet text to render (X is a React SPA — domcontentloaded fires before content)
  await page.waitForSelector('article [data-testid="tweetText"]', { timeout: 15000 }).catch(() => {});

  // Scroll up gently to surface parent tweets without evicting the focused tweet from X's virtualizer
  await page.mouse.wheel({ deltaY: -800 });
  await humanPause(600, 1000);

  // Build thread context only up to (and including) the mention tweet.
  // Articles after it are replies TO the mention — not context for our reply.
  const threadResult = await page.evaluate((mentionId) => {
    const articles = Array.from(document.querySelectorAll("article"));

    // Find the mention tweet by its status ID in any timestamp link href
    let mentionIndex = articles.length - 1; // default: use all if not found
    for (let i = 0; i < articles.length; i++) {
      const hrefs = Array.from(articles[i].querySelectorAll<HTMLAnchorElement>("a[href*='/status/']"))
        .map(a => a.getAttribute("href") ?? "");
      if (hrefs.some(h => h.includes(`/status/${mentionId}`))) {
        mentionIndex = i;
        break;
      }
    }

    const lines: string[] = [];
    for (let i = 0; i <= mentionIndex; i++) {
      const timeAnchor = articles[i].querySelector<HTMLAnchorElement>("a[href*='/status/'] > time")?.closest("a");
      const href = timeAnchor?.getAttribute("href") ?? "";
      const author = href.match(/^\/([^/]+)\/status\//)?.[1] ?? null;
      if (!author) continue;
      const tweetTextEl = articles[i].querySelector<HTMLElement>('[data-testid="tweetText"]');
      const text = tweetTextEl?.innerText?.trim() ?? "";
      if (!text) continue;
      lines.push(`${author}: ${text}`);
    }

    const lastAuthor = lines.length > 0 ? (lines[lines.length - 1].split(":")[0] ?? null) : null;
    return { threadText: lines.join("\n"), lastAuthor };
  }, mentionId);

  // Scroll down to load replies, then check if our reply is already the last one
  await page.mouse.wheel({ deltaY: 800 });
  await humanPause(500, 800);

  const alreadyReplied = await hasOurReplyInThread(page, myHandle, mentionId);

  return { threadText: threadResult.threadText, alreadyReplied, lastAuthor: threadResult.lastAuthor };
}

// Returns mentions/replies from the X notifications mentions tab.
// Pass myHandle to filter out the bot's own tweets that may appear on the mentions page.
export async function getMentionReplies(page: Page, myHandle: string): Promise<Post[]> {
  await page.goto("https://x.com/notifications/mentions", { waitUntil: "domcontentloaded", timeout: 30000 });
  await humanPause(1000, 2000);

  await page.mouse.wheel({ deltaY: 400 });
  await humanPause(600, 1000);

  try {
    await page.waitForSelector("article", { timeout: 15000 });
  } catch {
    return [];
  }

  const handle = myHandle.replace(/^@/, "").toLowerCase();

  const mentions = await page.evaluate((myHandle) => {
    const articles = Array.from(document.querySelectorAll("article")).slice(0, 5);
    const results: { id: string | null; url: string; text: string }[] = [];

    for (const article of articles) {
      const text = (article as HTMLElement).innerText ?? "";

      // Use the timestamp link — it always points to the mention tweet's own status URL.
      // The href format is /{author}/status/{id}, so we can extract the author too.
      const timeAnchor = article.querySelector<HTMLAnchorElement>('a[href*="/status/"] > time')?.closest("a");
      const href = timeAnchor?.getAttribute("href");
      if (!href) continue;

      // Skip tweets authored by ourselves — the mentions page can surface our own tweets
      const authorMatch = href.match(/^\/([^/]+)\/status\//);
      const author = authorMatch?.[1]?.toLowerCase();
      if (author === myHandle) continue;

      const match = href.match(/\/status\/(\d+)/);
      const id = match?.[1] ?? null;
      if (!id) continue;

      const url = href.startsWith("http") ? href : `https://x.com${href}`;
      results.push({ id, url, text });
    }
    return results;
  }, handle);

  // Sort newest-first by snowflake ID so the loop in runMentionReplies processes
  // latest mentions first and can safely break when it hits an already-replied one.
  return mentions
    .filter((m) => m.id)
    .sort((a, b) => (BigInt(b.id!) > BigInt(a.id!) ? 1 : -1))
    .map((m) => ({ id: m.id!, url: m.url, text: m.text }));
}

export async function searchLivePosts(page: Page, query: string, { maxResults = 20, log }: { maxResults?: number; log?: (msg: string) => void } = {}): Promise<{ posts: Post[]; page: Page }> {
  const advancedQuery = query;

  // Use a mutable reference so we can swap to a new tab if Chrome freezes
  let activePage = page;

  const searchSelector = 'input[data-testid="SearchBox_Search_Input"], input[placeholder*="Search"]';
  const currentUrl = activePage.url();
  log?.(`[search] Looking for search box on current page (${currentUrl.slice(0, 60)})`);

  // If stuck on compose modal, try to close it
  if (currentUrl.includes("/compose/")) {
    log?.(`[search] Closing compose modal before searching`);
    const raceTimeout = (ms: number) => new Promise<never>((_, rej) => setTimeout(() => rej(new Error("timeout")), ms));
    await Promise.race([
      (async () => {
        const closed = await activePage.$('[data-testid="app-bar-close"], [aria-label="Close"], button[aria-label="close"]')
          .then(btn => btn ? btn.click().then(() => true) : false)
          .catch(() => false);
        if (!closed) {
          await activePage.keyboard.press("Escape").catch(() => {});
        }
        await humanPause(500, 800);
        await activePage.$('[data-testid="confirmationSheetCancel"]')
          .then(btn => btn?.click())
          .catch(() => {});
        await humanPause(500, 800);
        log?.(`[search] After closing compose: ${activePage.url()}`);
      })(),
      raceTimeout(5000),
    ]).catch(async () => {
      log?.(`[search] Chrome frozen on compose — opening fresh tab`);
      try {
        const browser = activePage.browser();
        const newPage = await browser.newPage();
        await stealthPage(newPage);
        await newPage.setViewport({ width: 1440, height: 900 });
        await activePage.close().catch(() => {});
        activePage = newPage;
        await activePage.goto("https://x.com/home", { waitUntil: "domcontentloaded", timeout: 30000 });
        await humanPause(1000, 1500);
        log?.(`[search] Fresh tab ready: ${activePage.url()}`);
      } catch (e) {
        throw Object.assign(new Error("Chrome frozen, tab reopen failed"), { pageInfo: "url=compose" });
      }
    });
  }

  const searchBoxFound = await activePage.waitForSelector(searchSelector, { timeout: 5000 }).then(() => true).catch(() => false);

  if (!searchBoxFound) {
    log?.(`[search] Search box not found — navigating to home (currently: ${activePage.url()})`);
    try {
      await activePage.goto("https://x.com/home", { waitUntil: "domcontentloaded", timeout: 30000 });
      await humanPause(1500, 2500);
      log?.(`[search] After home navigation: ${activePage.url()}`);
    } catch (e) {
      const err = e as Error & { pageInfo?: string };
      try { err.pageInfo = `url=${activePage.url()} (home navigation timeout — Chrome may be frozen)`; } catch { /* ignore */ }
      throw err;
    }
  }

  log?.(`[search] Clicking search box on: ${activePage.url()}`);
  await activePage.click(searchSelector).catch(() => {});
  await humanPause(400, 800);

  await activePage.keyboard.down("Control").catch(() => {});
  await activePage.keyboard.press("a").catch(() => {});
  await activePage.keyboard.up("Control").catch(() => {});
  await activePage.keyboard.type(advancedQuery, { delay: 60 });
  await humanPause(500, 900);
  await activePage.keyboard.press("Enter");
  log?.(`[search] Search submitted for "${query}"`);

  await humanPause(1500, 2500);

  // Switch to "Latest" tab if not already there
  try {
    const latestTab = await activePage.$('a[href*="f=live"]');
    if (latestTab) {
      await latestTab.click();
      log?.(`[search] Clicked Latest tab`);
      await humanPause(1000, 1800);
    }
  } catch { /* ignore */ }

  await activePage.mouse.wheel({ deltaY: 600 });
  await humanPause(600, 1000);

  log?.(`[search] Waiting for articles... url=${activePage.url()}`);
  try {
    await activePage.waitForSelector("article", { timeout: 30000 });
    log?.(`[search] Articles found — scraping posts`);
  } catch (e) {
    const err = e as Error & { screenshotBase64?: string; screenshotError?: string; pageInfo?: string };
    try {
      const [title, curUrl, bodyText] = await Promise.all([
        activePage.title().catch(() => ""),
        activePage.url(),
        activePage.evaluate(() => document.body?.innerText?.slice(0, 300) ?? "").catch(() => ""),
      ]);
      err.pageInfo = `url=${curUrl} title="${title}" body="${bodyText.replace(/\n/g, " ")}"`;
    } catch { /* ignore */ }
    try {
      const shot = await activePage.screenshot({ encoding: "base64" });
      err.screenshotBase64 = typeof shot === "string" ? shot : Buffer.from(shot).toString("base64");
    } catch (se) {
      err.screenshotError = String((se as Error).message ?? se);
    }
    throw err;
  }

  const posts = await activePage.evaluate((limit: number) => {
    const articles = Array.from(document.querySelectorAll("article")).slice(0, limit);
    const out: Array<{ id: string; url: string; text: string; datetime: string | null }> = [];
    for (const article of articles) {
      const links = Array.from(article.querySelectorAll('a[href*="/status/"]'));
      const link = links
        .map((a) => a.getAttribute("href"))
        .find((href) => href && /\/status\/\d+/.test(href) && !href.includes("/analytics"));
      if (!link) continue;

      const match = link.match(/\/status\/(\d+)/);
      const id = match?.[1];
      if (!id) continue;

      const timeEl = article.querySelector("time");
      const datetime = timeEl?.getAttribute("datetime") ?? null;
      const postUrl = link.startsWith("http") ? link : `https://x.com${link}`;
      const text = article.innerText || "";

      out.push({ id, url: postUrl, text, datetime });
    }
    return out;
  }, maxResults);

  if (!Array.isArray(posts)) return { posts: [], page: activePage };

  return {
    posts: posts.map(p => {
      console.log(`[x] searchLivePosts: ${p.id} — ${p.url}`);
      return p as Post;
    }),
    page: activePage,
  };
}

export interface PostEngagement {
  commentFound: boolean;
  commentLikes: number;
  commentReposts: number;
  commentReplies: number;
  commentViews: number;
}

// Navigate to a post URL and scrape engagement stats.
// When commentUrl is provided (our own reply's URL), navigate there directly — much more reliable.
// Falls back to searching the original post's reply thread when commentUrl is absent.
export async function getPostEngagement(
  page: Page,
  postUrl: string,
  commentText: string,
  commentUrl?: string,
): Promise<PostEngagement> {
  const targetUrl = commentUrl ?? postUrl;
  await page.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: 30000 });
  await page.waitForSelector("article", { timeout: 30000 });

  const statusId = commentUrl?.match(/\/status\/(\d+)/)?.[1] ?? "";

  return page.evaluate((args) => {
    const { statusId, commentText, hasCommentUrl } = args;

    function parseCount(text: string): number {
      const s = (text ?? "").replace(/,/g, "").trim();
      if (!s) return 0;
      const m = s.match(/([\d.]+)\s*([KMB]?)/i);
      if (!m) return 0;
      const n = parseFloat(m[1]);
      const mul = { k: 1e3, m: 1e6, b: 1e9 }[(m[2] ?? "").toLowerCase()] ?? 1;
      return Math.round(n * mul);
    }

    function getArticleStats(article: Element): { likes: number; reposts: number; replies: number; views: number } {
      const likeBtn = article.querySelector<HTMLElement>('[data-testid="like"],[data-testid="unlike"]');
      const likeMatch = (likeBtn?.getAttribute("aria-label") ?? "").match(/([\d.,]+\s*[KMB]?)\s*like/i);
      const likes = likeMatch ? parseCount(likeMatch[1]) : 0;

      const repostBtn = article.querySelector<HTMLElement>('[data-testid="retweet"],[data-testid="unretweet"]');
      const repostMatch = (repostBtn?.getAttribute("aria-label") ?? "").match(/([\d.,]+\s*[KMB]?)\s*(repost|retweet)/i);
      const reposts = repostMatch ? parseCount(repostMatch[1]) : 0;

      const replyBtn = article.querySelector<HTMLElement>('[data-testid="reply"]');
      const replyMatch = (replyBtn?.getAttribute("aria-label") ?? "").match(/([\d.,]+\s*[KMB]?)\s*repl/i);
      const replies = replyMatch ? parseCount(replyMatch[1]) : 0;

      // Views: the action bar group div has aria-label like "5 likes, 39 views"
      let views = 0;
      const actionGroup = article.querySelector<HTMLElement>('[role="group"][aria-label]');
      if (actionGroup) {
        const groupLabel = actionGroup.getAttribute("aria-label") ?? "";
        const viewMatch = groupLabel.match(/([\d.,]+\s*[KMB]?)\s*view/i);
        if (viewMatch) views = parseCount(viewMatch[1]);
      }
      // Fallback: analytics link
      if (!views) {
        const viewLink = article.querySelector<HTMLElement>('a[href*="/analytics"]');
        if (viewLink) {
          const viewMatch = (viewLink.getAttribute("aria-label") ?? "").match(/([\d.,]+\s*[KMB]?)\s*view/i);
          if (viewMatch) views = parseCount(viewMatch[1]);
        }
      }

      return { likes, reposts, replies, views };
    }

    const articles = Array.from(document.querySelectorAll("article"));
    if (!articles.length) return { commentFound: false, commentLikes: 0, commentReposts: 0, commentReplies: 0, commentViews: 0 };

    if (hasCommentUrl && statusId) {
      // Find our comment article by its status ID in the timestamp link
      let commentIdx = -1;
      for (let i = 0; i < articles.length; i++) {
        const timeLink = articles[i].querySelector<HTMLAnchorElement>("a[href*='/status/'] > time")?.closest("a");
        if (timeLink?.getAttribute("href")?.includes(`/status/${statusId}`)) {
          commentIdx = i;
          break;
        }
      }
      if (commentIdx === -1) {
        // Comment not found on page — don't read parent post stats
        return { commentFound: false, commentLikes: 0, commentReposts: 0, commentReplies: 0, commentViews: 0 };
      }

      const commentStats = getArticleStats(articles[commentIdx]);

      return {
        commentFound: true,
        commentLikes: commentStats.likes,
        commentReposts: commentStats.reposts,
        commentReplies: commentStats.replies,
        commentViews: commentStats.views,
      };
    }

    // Fallback: navigated to original post, search replies for our comment text
    const needle = commentText.trim().toLowerCase().slice(0, 60);
    let commentFound = false;
    let commentLikes = 0;
    let commentReposts = 0;
    let commentReplies = 0;
    let commentViews = 0;
    for (let i = 1; i < articles.length; i++) {
      const tweetText = (articles[i].querySelector<HTMLElement>("[data-testid='tweetText']"))?.innerText?.trim()?.toLowerCase() ?? "";
      if (needle && tweetText.includes(needle)) {
        commentFound = true;
        const cs = getArticleStats(articles[i]);
        commentLikes = cs.likes;
        commentReposts = cs.reposts;
        commentReplies = cs.replies;
        commentViews = cs.views;
        break;
      }
    }
    return { commentFound, commentLikes, commentReposts, commentReplies, commentViews };
  }, { statusId, commentText: commentText.slice(0, 60), hasCommentUrl: Boolean(commentUrl) });
}

// ── Notification Monitor ────────────────────────────────────────────────────

export async function navigateToNotifications(page: Page): Promise<void> {
  await page.goto("https://x.com/notifications", { waitUntil: "domcontentloaded", timeout: 60000 });
  await humanPause(2000, 3500);
}

/**
 * Check if the bell icon notification in the nav sidebar is highlighted (has new notifications).
 * The highlighted state is indicated by a badge dot or the nav item having an aria-label
 * that includes a count, or a specific class that changes on highlight.
 */
export async function checkNotificationBellHighlighted(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    // X shows a badge on the notifications nav link when there are new notifications.
    // The nav link for notifications has aria-label="Notifications" or similar, and
    // when there are unread ones, a badge element appears inside it.
    const notifLink =
      document.querySelector('a[href="/notifications"]') ??
      document.querySelector('a[data-testid="AppTabBar_Notifications_Link"]');
    if (!notifLink) return false;

    // Check for badge indicator — X adds an aria-label like "Notifications (3)" or
    // renders a small dot/circle element inside the link
    const label = notifLink.getAttribute("aria-label") ?? "";
    if (/\(\d+\)/.test(label)) return true;

    // Also check for a visual badge dot element inside the nav icon
    const badge = notifLink.querySelector('[aria-label*="unread"], [data-testid*="badge"]');
    if (badge) return true;

    // Fallback: check if there's a div with a background color that acts as badge dot
    const allDivs = notifLink.querySelectorAll("div");
    for (const d of allDivs) {
      const style = window.getComputedStyle(d);
      // Badge dots are typically small circles with the brand color
      if (style.borderRadius === "50%" && d.offsetWidth > 0 && d.offsetWidth <= 12 &&
          style.backgroundColor && style.backgroundColor !== "rgba(0, 0, 0, 0)" &&
          style.backgroundColor !== "transparent") {
        return true;
      }
    }

    return false;
  });
}

/**
 * On the notifications page, find the top bell notification (post notifications),
 * click on it to open the timeline, then scrape posts from that timeline.
 * Skips reposts — only returns original posts.
 */
export async function readTopNotificationPosts(page: Page, count: number): Promise<Array<{
  handle: string;
  postUrl: string;
  postId: string;
  text: string;
}>> {
  await page.waitForSelector('[data-testid="notification"]', { timeout: 15000 }).catch(() => {});
  await humanPause(1000, 2000);

  // Step 1: Find and click the top bell notification
  const clicked = await page.evaluate(() => {
    const cells = document.querySelectorAll('[data-testid="cellInnerDiv"]');
    for (const cell of cells) {
      // Identify bell notifications by the bell SVG path
      const svgs = cell.querySelectorAll("svg");
      let isBell = false;
      for (const svg of svgs) {
        for (const p of svg.querySelectorAll("path")) {
          const d = p.getAttribute("d") ?? "";
          if (d.includes("7.051") || d.includes("M11.996 2c-4.062")) { isBell = true; break; }
        }
        if (isBell) break;
      }
      if (!isBell) continue;

      const notif = cell.querySelector('[data-testid="notification"]') as HTMLElement | null;
      if (notif) { notif.click(); return true; }
    }
    return false;
  });

  if (!clicked) {
    console.log("[x] readTopNotificationPosts: no bell notification found to click");
    return [];
  }

  // Step 2: Wait for timeline to load after clicking notification
  await humanPause(2000, 3000);
  try {
    await page.waitForSelector('[data-testid="tweet"]', { timeout: 15000 });
  } catch {
    console.log("[x] readTopNotificationPosts: timeline didn't load after clicking notification");
    return [];
  }
  await humanPause(500, 1000);

  // Step 3: Scrape posts from the timeline — skip reposts
  return page.evaluate((maxCount) => {
    const results: Array<{ handle: string; postUrl: string; postId: string; text: string }> = [];
    const articles = document.querySelectorAll('[data-testid="tweet"]');

    for (const article of articles) {
      if (results.length >= maxCount) break;

      // Check for repost — socialContext contains "reposted"
      const cell = article.closest('[data-testid="cellInnerDiv"]') ?? article.parentElement;
      const socialCtx = cell?.querySelector('[data-testid="socialContext"]');
      if (socialCtx && /reposted/i.test(socialCtx.textContent ?? "")) continue;

      // Extract post URL and handle from the tweet
      const statusLinks = article.querySelectorAll<HTMLAnchorElement>('a[href*="/status/"]');
      let postUrl = "";
      let postId = "";
      let handle = "";
      for (const link of statusLinks) {
        const href = link.getAttribute("href") ?? "";
        if (href.includes("/analytics")) continue;
        const match = href.match(/\/([a-zA-Z0-9_]+)\/status\/(\d+)/);
        if (match) {
          handle = match[1];
          postId = match[2];
          postUrl = `https://x.com${href}`;
          break;
        }
      }
      if (!postUrl || !handle || !postId) continue;
      if (results.some(r => r.postId === postId)) continue;

      const textEl = article.querySelector<HTMLElement>('[data-testid="tweetText"]');
      const text = textEl?.innerText?.trim() ?? "";

      results.push({ handle, postUrl, postId, text });
    }

    return results;
  }, count);
}

/**
 * Click the notification bell icon in the sidebar nav to navigate to notifications page.
 */
export async function clickNotificationBell(page: Page): Promise<void> {
  await page.evaluate(() => {
    const notifLink =
      document.querySelector<HTMLElement>('a[href="/notifications"]') ??
      document.querySelector<HTMLElement>('a[data-testid="AppTabBar_Notifications_Link"]');
    if (notifLink) notifLink.click();
  });
  await humanPause(2000, 3500);
}
