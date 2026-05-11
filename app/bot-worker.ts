import path from "node:path";
import { pathToFileURL } from "node:url";
import fs from "node:fs";

const appPath = process.env.XAUTO_APP_PATH;
if (!appPath) {
  console.error("[bot-worker] FATAL: Missing XAUTO_APP_PATH");
  process.exit(1);
}

console.log(`[bot-worker] appPath=${appPath}`);
console.log(`[bot-worker] platform=${process.env.XAUTO_PLATFORM ?? "(none)"} headless=${process.env.XAUTO_HEADLESS ?? "false"}`);

// Forward --config and --user from the args passed by app/main.ts
process.argv = process.argv; // keep as-is; session.ts reads them directly

const sessionPath = path.join(appPath, "dist", "src", "session.js");
console.log(`[bot-worker] Loading session from ${sessionPath}`);

if (!fs.existsSync(sessionPath)) {
  console.error(`[bot-worker] FATAL: session.js not found at ${sessionPath}`);
  process.exit(1);
}

const sessionUrl = pathToFileURL(sessionPath).href;

const mod = await import(sessionUrl) as { runSession?: () => Promise<void> };
if (typeof mod.runSession !== "function") {
  console.error("[bot-worker] FATAL: runSession export not found in session.js");
  process.exit(1);
}

try {
  await mod.runSession();
} catch (err) {
  const message = (err as Error)?.message ?? String(err);
  console.log(`[BOT_ALERT] Session crashed: ${message}`);
  process.exit(1);
}
