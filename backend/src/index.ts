import dns from "node:dns";
dns.setServers(["8.8.8.8", "8.8.4.4"]);
import { config as loadEnv } from "dotenv";
import { fileURLToPath } from "node:url";
import { resolve, dirname } from "node:path";
import express from "express";
import cors from "cors";
import { createServer } from "node:http";
import { pathToFileURL } from "node:url";
import { connectDb } from "./db.js";
import { authRouter } from "./routes/auth.js";
import { walletAuthRouter } from "./routes/wallet-auth.js";
import { stateRouter } from "./routes/state.js";
import { aiRouter } from "./routes/ai.js";
import { adminRouter } from "./routes/admin.js";
import { remoteBotRouter, recoverBots } from "./routes/remote-bot.js";
import { personasRouter } from "./routes/personas.js";
import { campaignsRouter } from "./routes/campaigns.js";
import { engagementRouter } from "./routes/engagement.js";
import { attachWss, broadcast } from "./ws.js";

// Load backend-specific secrets (MONGODB_URL, JWT_SECRET) from backend/.env.
// These must NOT live in the root .env — they should never be accessible to
// client-side code or the Electron renderer process.
// All imported modules access process.env inside function bodies, so loading
// here (before any function calls) is safe.
loadEnv({ path: resolve(dirname(fileURLToPath(import.meta.url)), "../.env") });

export function createApp() {
  const app = express();
  app.use(cors({ origin: process.env.CORS_ORIGIN ?? "*", credentials: true }));
  app.use(express.json({ limit: "1gb" }));
  app.get("/health", (_req, res) => res.json({ ok: true }));

  // Latest app version — stored in memory, set by CI webhook
  let latestAppVersion: string | null = null;

  // CI calls this after a release to notify all connected clients
  // POST /api/release-notify?version=6.0.4&secret=<RELEASE_SECRET>
  app.post("/api/release-notify", (req, res) => {
    const secret = process.env.RELEASE_SECRET ?? "replydude-release-2026";
    if (req.query.secret !== secret) { res.status(401).json({ error: "unauthorized" }); return; }
    const version = String(req.query.version ?? req.body?.version ?? "");
    if (!version) { res.status(400).json({ error: "version required" }); return; }
    latestAppVersion = version;
    console.log(`[release] New version notified: ${version}`);
    broadcast("new-release", undefined, { version });
    res.json({ ok: true, version });
  });

  // Electron clients check this on connect to see if they're outdated
  app.get("/api/latest-version", (_req, res) => {
    res.json({ version: latestAppVersion });
  });

  // Public download proxy — streams builds from GitLab packages without exposing the deploy token
  const GITLAB_PKG_BASE = "https://gitlab.com/api/v4/projects/80502258/packages/generic/release/latest";
  const DEPLOY_TOKEN = process.env.GITLAB_DEPLOY_TOKEN ?? "gldt-DFoLGimRse2MhRyg6zd_";
  const DOWNLOAD_FILES: Record<string, { glob: string; contentType: string; ext: string }> = {
    windows: { glob: "ReplyDude-Setup-*.exe", contentType: "application/octet-stream", ext: ".exe" },
    linux: { glob: "ReplyDude-*.AppImage", contentType: "application/octet-stream", ext: ".AppImage" },
    deb: { glob: "replydude_*_amd64.deb", contentType: "application/octet-stream", ext: ".deb" },
  };

  app.get("/api/download/:platform", async (req, res) => {
    const platform = req.params.platform as string;
    const fileInfo = DOWNLOAD_FILES[platform];
    if (!fileInfo) { res.status(400).json({ error: "Invalid platform. Use: windows, linux, or deb" }); return; }

    try {
      // Fetch the latest.yml or latest-linux.yml to get the actual filename
      const ymlName = platform === "windows" ? "latest.yml" : "latest-linux.yml";
      const ymlRes = await fetch(`${GITLAB_PKG_BASE}/${ymlName}`, {
        headers: { "Deploy-Token": DEPLOY_TOKEN },
      });
      if (!ymlRes.ok) { res.status(502).json({ error: "Could not fetch version info" }); return; }
      const ymlText = await ymlRes.text();

      // Parse filename from yml — look for the right extension
      const lines = ymlText.split("\n");
      let filename = "";
      for (const line of lines) {
        const match = line.match(/url:\s*(.+)/);
        if (match) {
          const f = match[1].trim();
          if (f.endsWith(fileInfo.ext)) { filename = f; break; }
        }
      }
      if (!filename) { res.status(404).json({ error: `No ${platform} build found` }); return; }

      // Stream the file from GitLab to the user
      const fileUrl = `${GITLAB_PKG_BASE}/${encodeURIComponent(filename)}`;
      const fileRes = await fetch(fileUrl, {
        headers: { "Deploy-Token": DEPLOY_TOKEN },
      });
      if (!fileRes.ok || !fileRes.body) { res.status(502).json({ error: "Download failed" }); return; }

      res.setHeader("Content-Type", fileInfo.contentType);
      res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
      if (fileRes.headers.get("content-length")) {
        res.setHeader("Content-Length", fileRes.headers.get("content-length")!);
      }

      // Pipe the stream
      const reader = fileRes.body.getReader();
      const pump = async (): Promise<void> => {
        const { done, value } = await reader.read();
        if (done) { res.end(); return; }
        res.write(Buffer.from(value));
        return pump();
      };
      await pump();
    } catch (err) {
      if (!res.headersSent) res.status(500).json({ error: String((err as Error).message) });
    }
  });

  app.use("/api/auth", authRouter);
  app.use("/api/wallet", walletAuthRouter);
  app.use("/wallet", express.static(resolve(dirname(fileURLToPath(import.meta.url)), "public/wallet")));

  app.use("/api/state", stateRouter);
  app.use("/api/ai", aiRouter);
  app.use("/api/admin", adminRouter);
  app.use("/api/remote-bot", remoteBotRouter);
  app.use("/api/personas", personasRouter);
  app.use("/api/campaigns", campaignsRouter);
  app.use("/api/engagement", engagementRouter);
  return app;
}

export async function startServer(port?: number): Promise<number> {
  const mongoUrl = process.env.MONGODB_URL;
  if (!mongoUrl) throw new Error("MONGODB_URL is required");

  await connectDb(mongoUrl);
  recoverBots().catch(err => console.error("[remote-bot] Recovery error:", err));

  const app = createApp();
  const _port = port ?? Number(process.env.PORT ?? 3000);

  const server = await new Promise<ReturnType<typeof createServer>>((resolve, reject) => {
    const s = createServer(app);
    attachWss(s);
    s.listen(_port, () => resolve(s)).on("error", reject);
  });

  const actualPort = (server.address() as { port: number }).port;
  console.log(`[backend] Server running on http://localhost:${actualPort}`);

  // Start Solana payment listener
  try {
    const { startPaymentListener } = await import("./lib/payment-listener.js");
    await startPaymentListener();
  } catch (err) {
    console.log("[backend] Payment listener not started:", (err as Error).message);
  }

  return actualPort;
}

// Run directly: tsx backend/src/index.ts  or  node dist/backend/src/index.js
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  startServer(Number(process.env.PORT ?? 3000)).catch((err) => {
    console.error("[backend] Fatal:", err);
    process.exit(1);
  });
}
