import fs from "node:fs/promises";
import path from "node:path";

const root = process.cwd();
const dist = path.join(root, "dist");
const targetName = "X Automation Setup.exe";
const targetPath = path.join(root, targetName);

async function listExeFiles(dir) {
  const out = [];
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name.toLowerCase() === "win-unpacked") continue; // ignore portable folder
      out.push(...(await listExeFiles(p)));
    } else if (e.isFile() && e.name.toLowerCase().endsWith(".exe")) {
      out.push(p);
    }
  }
  return out;
}

async function main() {
  // Delete old predictable target.
  await fs.rm(targetPath, { force: true });

  let candidates = [];
  try {
    candidates = await listExeFiles(dist);
  } catch {
    // ignore
  }

  if (candidates.length === 0) {
    throw new Error("No installer .exe found under dist/. Build likely failed.");
  }

  // Pick newest by mtime.
  const withStats = await Promise.all(
    candidates.map(async (p) => ({ p, stat: await fs.stat(p) }))
  );
  withStats.sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs);
  const newest = withStats[0].p;

  await fs.copyFile(newest, targetPath);
  // eslint-disable-next-line no-console
  console.log(`[copy] Copied ${newest} -> ${targetPath}`);
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error("[copy] Error:", err?.message ?? err);
  process.exit(1);
});

