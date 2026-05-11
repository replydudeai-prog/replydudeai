#!/usr/bin/env node

import fs from "fs";
import path from "path";
import { execSync, spawnSync } from "child_process";
import { URL } from "url";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const log = (msg) => console.log(`[INFO]  ${msg}`);
const err = (msg) => console.error(`[ERROR] ${msg}`);
const ok  = (msg) => console.log(`[OK]    ${msg}`);

const SUPPORTED = ["instagram.com", "twitter.com", "x.com", "tiktok.com", "youtube.com", "youtu.be", "reddit.com"];

function isAvailable(cmd) {
  try { execSync(`${cmd} --version`, { stdio: "pipe" }); return true; }
  catch { return false; }
}

function downloadWithGalleryDl(postUrl, outputDir) {
  log("Trying gallery-dl (images/galleries)...");
  const result = spawnSync(
    "gallery-dl",
    [
      postUrl,
      "-d", outputDir,
      "--no-mtime",
    ],
    { encoding: "utf8" }
  );

  if (result.status === 0) {
    // gallery-dl doesn't print the saved path, so we scan for new files
    return result.stdout.trim();
  }
  throw new Error(result.stderr || "gallery-dl failed");
}

function downloadWithYtDlp(postUrl, outputDir) {
  log("Trying yt-dlp (video/gif)...");
  const result = spawnSync(
    "yt-dlp",
    [
      postUrl,
      "-o", path.join(outputDir, "%(id)s.%(ext)s"),
      "--no-playlist",
      "--merge-output-format", "mp4",
      "--quiet",
      "--print", "after_move:filepath",
    ],
    { encoding: "utf8" }
  );

  if (result.status === 0) return result.stdout.trim().split("\n").pop() || null;
  throw new Error(result.stderr || "yt-dlp failed");
}

function isVideoUrl(url) {
  // YouTube is always video; others we'll try gallery-dl first
  return ["youtube.com", "youtu.be"].some((s) => url.includes(s));
}

function snapshotDir(dir) {
  if (!fs.existsSync(dir)) return new Set();
  return new Set(fs.readdirSync(dir, { recursive: true }).map(f => path.join(dir, f)));
}

async function main() {
  const postUrl = process.argv[2];

  if (!postUrl) {
    console.log("Usage: node downloader.mjs <url>");
    console.log("Supports: Instagram, Twitter/X, TikTok, YouTube, Reddit");
    process.exit(1);
  }

  let hostname;
  try {
    hostname = new URL(postUrl).hostname.replace("www.", "");
    if (!SUPPORTED.some((s) => hostname.includes(s))) {
      err(`Unsupported site: ${hostname}`);
      err(`Supported: ${SUPPORTED.join(", ")}`);
      process.exit(1);
    }
  } catch {
    err("Invalid URL provided.");
    process.exit(1);
  }

  const outputDir = path.resolve(__dirname, "downloads");
  if (!fs.existsSync(outputDir)) fs.mkdirSync(outputDir, { recursive: true });

  log(`Platform   : ${hostname}`);
  log(`Target URL : ${postUrl}`);
  log(`Output dir : ${outputDir}`);
  console.log("");

  const hasYtDlp      = isAvailable("yt-dlp");
  const hasGalleryDl  = isAvailable("gallery-dl");

  console.log({ hasYtDlp, hasGalleryDl });

  if (!hasYtDlp && !hasGalleryDl) {
    err("Neither yt-dlp nor gallery-dl found. Install both:");
    err("  pip install yt-dlp gallery-dl");
    process.exit(1);
  }

  const forceVideo = isVideoUrl(postUrl);
  const before = snapshotDir(outputDir);
  let usedTool = null;
  let savedPath = null;

  // --- Strategy: gallery-dl first (unless it's purely a video site) ---
  if (!forceVideo && hasGalleryDl) {
    try {
      downloadWithGalleryDl(postUrl, outputDir);
      usedTool = "gallery-dl";
    } catch (e) {
      log(`gallery-dl failed (${e.message.split("\n")[0]}), falling back to yt-dlp...`);
    }
  }

  // --- Fallback / video-only: yt-dlp ---
  if (!usedTool) {
    if (!hasYtDlp) {
      err("yt-dlp not found. Install: pip install yt-dlp");
      process.exit(1);
    }
    try {
      savedPath = downloadWithYtDlp(postUrl, outputDir);
      usedTool = "yt-dlp";
    } catch (e) {
      const msg = e.message || "";
      if (msg.includes("There is no video in this post")) {
        err("This post has no video and gallery-dl also failed. The post may be images-only — make sure gallery-dl is installed.");
      } else if (msg.includes("Private") || msg.includes("login") || msg.includes("age-restricted")) {
        err("This post requires authentication.");
        err("Try adding cookies: yt-dlp --cookies-from-browser chrome <url>");
      } else {
        err(`Download failed: ${msg}`);
      }
      process.exit(1);
    }
  }

  // --- Report results ---
  console.log("");
  const after = snapshotDir(outputDir);
  const newFiles = [...after].filter(f => !before.has(f) && fs.statSync(f).isFile());

  if (savedPath && fs.existsSync(savedPath)) newFiles.push(savedPath);

  if (newFiles.length === 0) {
    err("Download seemed to succeed but no new files were found.");
    process.exit(1);
  }

  ok(`Download complete via ${usedTool}!`);
  for (const f of newFiles) {
    const size = (fs.statSync(f).size / (1024 * 1024)).toFixed(2);
    ok(`File : ${f}  (${size} MB)`);
  }
}

main().catch((e) => {
  err(`Unexpected error: ${e.message}`);
  process.exit(1);
});