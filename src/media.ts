import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync, mkdirSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, extname, sep } from "node:path";
import { getDefaultUserDataDir } from "./x.js";

/** Resolves the gallery-dl binary — prefers the bundled version shipped with the app. */
function resolveGalleryDlBin(): string {
  const bin = process.platform === "win32" ? "gallery-dl.exe" : "gallery-dl";
  // 1. Packaged release: extraResources lands in process.resourcesPath
  const resourcesPath = process.env.XAUTO_RESOURCES_PATH;
  if (resourcesPath) {
    const bundled = join(resourcesPath, "bin", bin);
    if (existsSync(bundled)) return bundled;
  }
  // 2. Dev mode: bin/ at project root (XAUTO_APP_PATH = app.getAppPath() = project root)
  const appPath = process.env.XAUTO_APP_PATH;
  if (appPath) {
    const dev = join(appPath, "bin", bin);
    if (existsSync(dev)) return dev;
  }
  // 3. System PATH fallback
  return "gallery-dl";
}

const EXT_TO_MIME: Record<string, string> = {
  mp4:  "video/mp4",
  webm: "video/webm",
  mkv:  "video/x-matroska",
  mov:  "video/quicktime",
  gif:  "image/gif",
  jpg:  "image/jpeg",
  jpeg: "image/jpeg",
  png:  "image/png",
  webp: "image/webp",
};

function findFilesRecursive(dir: string): string[] {
  const entries = readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...findFilesRecursive(full));
    else files.push(full);
  }
  return files;
}

function inferYtBrowser(browser: string, userDataDir: string | null | undefined): string {
  if (browser === "opera-gx") return "opera";
  const dir = (userDataDir ?? "").toLowerCase();
  if (dir.includes("chromium"))                          return "chromium";
  if (dir.includes("google-chrome") || dir.includes("chrome")) return "chrome";
  if (dir.includes("brave"))                             return "brave";
  if (dir.includes("msedge") || dir.includes("edge"))   return "edge";
  if (dir.includes("firefox"))                           return "firefox";
  const map: Record<string, string> = { chrome: "chrome", chromium: "chromium", brave: "brave", edge: "edge", firefox: "firefox", opera: "opera" };
  return map[browser] ?? "chrome";
}

function cookiesArg(ytBrowser: string, userDataDir: string, profileDir: string | null | undefined): string {
  const profilePath = profileDir ? join(userDataDir, profileDir) : userDataDir;
  return `${ytBrowser}:${profilePath.split(sep).join("/")}`;
}

function tryGalleryDl(
  postUrl: string, ytBrowser: string,
  userDataDir: string | null | undefined, profileDir: string | null | undefined,
  log?: (msg: string, level?: "info" | "warn" | "error") => void,
): { base64: string; contentType: string; isVideo: boolean } | null {
  const stamp  = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const outDir = join(tmpdir(), `xauto-gdl-${stamp}`);
  mkdirSync(outDir, { recursive: true });

  const galleryDlBin = resolveGalleryDlBin();
  const args = ["-D", outDir, "--no-part", "-q"];
  if (userDataDir) args.push("--cookies-from-browser", cookiesArg(ytBrowser, userDataDir, profileDir));
  args.push(postUrl);

  const info = `[media] gallery-dl: ${postUrl.slice(0, 100)} (bin=${galleryDlBin})`;
  console.log(info);
  log?.(info);
  const result = spawnSync(galleryDlBin, args, { timeout: 60_000 });

  try {
    if (result.status !== 0) {
      const msg = `[media] gallery-dl failed (${result.status}): ${result.stderr?.toString().slice(0, 300)}`;
      console.warn(msg);
      log?.(msg, "warn");
      return null;
    }

    const files = findFilesRecursive(outDir);
    if (!files.length) {
      const msg = `[media] gallery-dl: no files downloaded`;
      console.warn(msg);
      log?.(msg, "warn");
      return null;
    }

    const filePath    = files[0];
    const ext         = extname(filePath).slice(1).toLowerCase();
    const contentType = EXT_TO_MIME[ext] ?? "image/jpeg";
    const isVideo     = contentType.startsWith("video/") || ext === "gif";
    const data        = readFileSync(filePath);
    const base64      = data.toString("base64");
    const ok = `[media] gallery-dl: ${(data.byteLength / 1024).toFixed(1)} KB — ${contentType}`;
    console.log(ok);
    log?.(ok);
    return { base64, contentType, isVideo };
  } finally {
    try { rmSync(outDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

/**
 * Downloads media for a post URL using gallery-dl with browser cookies.
 * Works for both images and videos on X and Instagram.
 */
export async function downloadMediaViaGalleryDl(
  postUrl: string,
  browser: string,
  userDataDir: string | null | undefined,
  profileDir: string | null | undefined,
  log?: (msg: string, level?: "info" | "warn" | "error") => void,
): Promise<{ base64: string; contentType: string; isVideo: boolean } | null> {
  const resolvedDataDir = userDataDir || getDefaultUserDataDir(browser as "opera-gx" | "chrome" | "bundled-chromium") || undefined;
  const resolvedProfileDir = profileDir || (resolvedDataDir ? "Default" : undefined);
  const ytBrowser = inferYtBrowser(browser, resolvedDataDir);
  const info = `[media] downloading: ${postUrl.slice(0, 100)} (browser=${resolvedDataDir ? ytBrowser : "none"})`;
  console.log(info);
  log?.(info);
  return tryGalleryDl(postUrl, ytBrowser, resolvedDataDir, resolvedProfileDir, log);
}
