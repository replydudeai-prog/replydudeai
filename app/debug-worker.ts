import path from "node:path";
import { pathToFileURL } from "node:url";

const appPath = process.env.XAUTO_APP_PATH;
if (!appPath) {
  process.stdout.write(JSON.stringify({ type: "error", message: "Missing XAUTO_APP_PATH" }) + "\n");
  process.exit(1);
}

const runnerPath = path.join(appPath, "dist", "src", "debug-runner.js");
const runnerUrl = pathToFileURL(runnerPath).href;

await import(runnerUrl);
