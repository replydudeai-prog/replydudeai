import fs from "node:fs/promises";
import path from "node:path";

const distDir = path.resolve(process.cwd(), "dist");

try {
  await fs.rm(distDir, { recursive: true, force: true });
  // eslint-disable-next-line no-console
  console.log(`[clean] Removed ${distDir}`);
} catch (err) {
  // eslint-disable-next-line no-console
  console.warn("[clean] Failed to remove dist:", err?.message ?? err);
}

