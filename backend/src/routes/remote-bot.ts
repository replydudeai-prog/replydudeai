import { Router, type Request, type Response } from "express";
import { spawn, type ChildProcess } from "node:child_process";
import { resolve, dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { ObjectId } from "mongodb";
import jwt from "jsonwebtoken";
import { users, activityLogs } from "../db.js";
import { broadcast as wsBroadcast } from "../ws.js";
import { requireAuth, type AuthRequest } from "../middleware/requireAuth.js";

function generateTokenForUser(userId: string): string {
  const secret = process.env.JWT_SECRET ?? "changeme";
  return jwt.sign({ sub: userId }, secret, { expiresIn: "30d" });
}

export const remoteBotRouter = Router();
remoteBotRouter.use(requireAuth as (req: Request, res: Response, next: () => void) => void);

// Per-user running processes: userId → ChildProcess
const runningBots = new Map<string, ChildProcess>();

// Per-user engagement-only processes
const runningEngagement = new Map<string, ChildProcess>();

// Per-user scheduled re-spawn timers
const scheduleTimers = new Map<string, ReturnType<typeof setTimeout>>();

// Per-user engagement check timers (fire once in the middle of the wait window)
const engagementTimers = new Map<string, ReturnType<typeof setTimeout>>();

// Per-user spawn params for rescheduling
interface SpawnParams { token: string; workerPath: string; appPath: string; backendUrl: string; }
const spawnParams = new Map<string, SpawnParams>();

// Per-user SSE subscribers: userId → Set of Response
const sseClients = new Map<string, Set<Response>>();

/** Write a server-side event to the activity_logs collection + WebSocket + SSE. */
async function serverLog(userId: string, message: string, level: "info" | "warn" | "error" = "info"): Promise<void> {
  const doc = {
    _id: new ObjectId().toHexString(),
    userId,
    ts: new Date(),
    level,
    platform: "system" as const,
    context: "server-bot",
    message,
  };
  try { await activityLogs().insertOne(doc); } catch { /* best-effort */ }
  wsBroadcast("activity-log", userId, doc);
  broadcast(userId, `[server] ${message}\n`);
}

// Per-user log ring-buffer (last 200 lines) so late-connecting SSE clients catch up.
// Buffer stores raw SSE payload strings (the part after "data: ") so they can be
// replayed verbatim to new clients, covering both { text } and { status } events.
const LOG_BUFFER_MAX = 200;
const logBuffers = new Map<string, string[]>();

function bufferPayload(userId: string, payload: string) {
  const buf = logBuffers.get(userId) ?? [];
  buf.push(payload);
  if (buf.length > LOG_BUFFER_MAX) buf.splice(0, buf.length - LOG_BUFFER_MAX);
  logBuffers.set(userId, buf);
}

function sendToClients(userId: string, payload: string) {
  const clients = sseClients.get(userId);
  if (!clients) return;
  for (const res of clients) {
    try { res.write(`data: ${payload}\n\n`); } catch { /* disconnected */ }
  }
}

function broadcast(userId: string, text: string) {
  const payload = JSON.stringify({ text });
  bufferPayload(userId, payload);
  sendToClients(userId, payload);
}

function broadcastStatus(userId: string, status: "running" | "stopped" | "scheduled", nextRunAt?: number) {
  const payload = JSON.stringify({ status, ...(nextRunAt !== undefined ? { nextRunAt } : {}) });
  bufferPayload(userId, payload);
  sendToClients(userId, payload);
  wsBroadcast("config-updated"); // no userId filter — admin panel needs all status updates
}

// Resolve the bot worker and session files relative to the backend deploy root.
// On server: DEPLOY_PATH/dist/src/session.js and DEPLOY_PATH/dist/app/bot-worker.js
// In dev: root/dist/src/session.js
function resolveWorkerPath(): string {
  const deployPath = process.env.XAUTO_BOT_PATH;
  if (deployPath) return join(deployPath, "dist", "app", "bot-worker.js");
  // Compiled backend lives at backend/dist/routes/remote-bot.js.
  // Go up 3 levels (routes → dist → backend) to reach the project root.
  const here = dirname(fileURLToPath(import.meta.url));
  return resolve(here, "..", "..", "..", "dist", "app", "bot-worker.js");
}

function resolveAppPath(): string {
  const deployPath = process.env.XAUTO_BOT_PATH;
  if (deployPath) return deployPath;
  const here = dirname(fileURLToPath(import.meta.url));
  return resolve(here, "..", "..", "..");
}

// POST /api/remote-bot/cookies  — upload cookies + localStorage for a platform
remoteBotRouter.post("/cookies", async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthRequest).userId;
    const { platform, cookies, localStorage: ls, sessionStorage: ss } = req.body as {
      platform: "x" | "instagram";
      cookies: unknown[];
      localStorage?: Record<string, string>;
      sessionStorage?: Record<string, string>;
    };
    if (!platform || !Array.isArray(cookies)) {
      res.status(400).json({ error: "platform and cookies[] required" });
      return;
    }
    const field = platform === "x" ? "serverCookiesX" : "serverCookiesInstagram";
    const lsField = platform === "x" ? "serverLocalStorageX" : "serverLocalStorageInstagram";
    const ssField = platform === "x" ? "serverSessionStorageX" : "serverSessionStorageInstagram";
    const update: Record<string, unknown> = { [field]: cookies, [`${field}UpdatedAt`]: new Date() };
    if (ls && typeof ls === "object") update[lsField] = ls;
    if (ss && typeof ss === "object") update[ssField] = ss;
    await users().updateOne({ _id: userId }, { $set: update });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

/** Spawn an engagement-only session for a user using their stored cookies. */
async function spawnEngagementForUser(userId: string, params: SpawnParams): Promise<void> {
  if (runningBots.has(userId) || runningEngagement.has(userId)) return; // main session takes priority

  const { token, appPath, backendUrl } = params;
  const engWorkerPath = join(appPath, "dist", "app", "engagement-worker.js");

  const user = await users().findOne({ _id: userId }).catch(() => null);
  if (!user) return;

  const cookiesX = (user as Record<string, unknown>).serverCookiesX as unknown[] | undefined;
  const cookiesInsta = (user as Record<string, unknown>).serverCookiesInstagram as unknown[] | undefined;
  if (!cookiesX?.length && !cookiesInsta?.length) return;

  const lsX = (user as Record<string, unknown>).serverLocalStorageX as Record<string, string> | undefined;
  const lsInsta = (user as Record<string, unknown>).serverLocalStorageInstagram as Record<string, string> | undefined;
  const ssX = (user as Record<string, unknown>).serverSessionStorageX as Record<string, string> | undefined;
  const ssInsta = (user as Record<string, unknown>).serverSessionStorageInstagram as Record<string, string> | undefined;

  const cookieEnv: Record<string, string> = {};
  if (cookiesX?.length)                      cookieEnv.XAUTO_COOKIES_X              = JSON.stringify(cookiesX);
  if (cookiesInsta?.length)                  cookieEnv.XAUTO_COOKIES_INSTAGRAM      = JSON.stringify(cookiesInsta);
  if (lsX && Object.keys(lsX).length)       cookieEnv.XAUTO_LOCALSTORAGE_X         = JSON.stringify(lsX);
  if (lsInsta && Object.keys(lsInsta).length) cookieEnv.XAUTO_LOCALSTORAGE_INSTAGRAM = JSON.stringify(lsInsta);
  if (ssX && Object.keys(ssX).length)       cookieEnv.XAUTO_SESSIONSTORAGE_X       = JSON.stringify(ssX);
  if (ssInsta && Object.keys(ssInsta).length) cookieEnv.XAUTO_SESSIONSTORAGE_INSTAGRAM = JSON.stringify(ssInsta);

  const child = spawn(process.execPath, [engWorkerPath, "--token", token], {
    cwd: appPath,
    env: {
      ...process.env,
      XAUTO_APP_PATH: appPath,
      XAUTO_DATA_PATH: appPath,
      BACKEND_URL: backendUrl,
      XAUTO_HEADLESS: "true",
      ...cookieEnv,
    },
  });

  runningEngagement.set(userId, child);
  child.on("exit", () => { runningEngagement.delete(userId); });
  child.on("error", () => { runningEngagement.delete(userId); });
  await serverLog(userId, `[engagement] Auto-check session started (pid ${child.pid})`);
}

/** Schedule a bot re-spawn at a given epoch ms, replacing any existing timer. */
function scheduleResume(userId: string, nextRunAtMs: number): void {
  const existing = scheduleTimers.get(userId);
  if (existing) clearTimeout(existing);
  const ms = Math.max(0, nextRunAtMs - Date.now());
  const timer = setTimeout(async () => {
    scheduleTimers.delete(userId);
    const savedParams = spawnParams.get(userId);
    if (!savedParams || runningBots.has(userId)) return;
    const newChild = await doSpawnBotAsync(userId, savedParams);
    runningBots.set(userId, newChild);
    await serverLog(userId, `Bot spawned — pid ${newChild.pid} (scheduled restart)`);
    broadcastStatus(userId, "running");
    await users().updateOne({ _id: userId }, {
      $set: { serverBotStatus: "running", serverBotStartedAt: new Date(), ...(newChild.pid !== undefined ? { serverBotPid: newChild.pid } : {}) },
      $unset: { serverBotLastError: "", serverBotNextRunAt: "" },
    });
  }, ms);
  scheduleTimers.set(userId, timer);
}

async function doSpawnBotAsync(userId: string, params: SpawnParams): Promise<ChildProcess> {
  const { token, workerPath, appPath, backendUrl } = params;
  spawnParams.set(userId, params);
  logBuffers.set(userId, []);

  // Fetch fresh cookies from DB so rescheduled restarts always use current cookies
  const user = await users().findOne({ _id: userId }).catch(() => null);
  const cookiesX = (user as Record<string, unknown> | null)?.serverCookiesX as unknown[] | undefined;
  const cookiesInsta = (user as Record<string, unknown> | null)?.serverCookiesInstagram as unknown[] | undefined;
  const lsX = (user as Record<string, unknown> | null)?.serverLocalStorageX as Record<string, string> | undefined;
  const lsInsta = (user as Record<string, unknown> | null)?.serverLocalStorageInstagram as Record<string, string> | undefined;
  const ssX = (user as Record<string, unknown> | null)?.serverSessionStorageX as Record<string, string> | undefined;
  const ssInsta = (user as Record<string, unknown> | null)?.serverSessionStorageInstagram as Record<string, string> | undefined;

  const cookieEnv: Record<string, string> = {};
  if (cookiesX?.length) cookieEnv.XAUTO_COOKIES_X = JSON.stringify(cookiesX);
  if (cookiesInsta?.length) cookieEnv.XAUTO_COOKIES_INSTAGRAM = JSON.stringify(cookiesInsta);
  if (lsX && Object.keys(lsX).length) cookieEnv.XAUTO_LOCALSTORAGE_X = JSON.stringify(lsX);
  if (lsInsta && Object.keys(lsInsta).length) cookieEnv.XAUTO_LOCALSTORAGE_INSTAGRAM = JSON.stringify(lsInsta);
  if (ssX && Object.keys(ssX).length) cookieEnv.XAUTO_SESSIONSTORAGE_X = JSON.stringify(ssX);
  if (ssInsta && Object.keys(ssInsta).length) cookieEnv.XAUTO_SESSIONSTORAGE_INSTAGRAM = JSON.stringify(ssInsta);

  const child = spawn(process.execPath, [workerPath, "--token", token], {
    cwd: appPath,
    env: {
      ...process.env,
      XAUTO_APP_PATH: appPath,
      XAUTO_DATA_PATH: appPath,
      BACKEND_URL: backendUrl,
      XAUTO_HEADLESS: "true",
      ...cookieEnv,
    },
  });

  // Attach stdout/stderr BEFORE any awaits so we never miss early crash output
  child.stdout?.on("data", async (buf: Buffer) => {
    const text = buf.toString();
    broadcast(userId, text);
    // Detect login expired alerts from the bot worker
    const alertMatch = text.match(/\[BOT_ALERT\].*?not logged in to (X \/ Twitter|Instagram)/i);
    if (alertMatch) {
      const platform = alertMatch[1].toLowerCase().includes("instagram") ? "instagram" : "x";
      await users().updateOne({ _id: userId }, { $addToSet: { loginExpiredPlatforms: platform } }).catch(() => {});
      wsBroadcast("config-updated"); // no userId filter — admin panel needs all status updates
    }
  });
  child.stderr?.on("data", (buf: Buffer) => broadcast(userId, buf.toString()));

  child.on("exit", async (code) => {
    runningBots.delete(userId);
    const cleanExit = code === 0 || code === null;
    const dbStatus = cleanExit ? "idle" : "error";
    const lastError = !cleanExit ? `Exited with code ${code}` : undefined;
    await users().updateOne({ _id: userId }, {
      $set: { serverBotStatus: dbStatus, ...(lastError ? { serverBotLastError: lastError } : {}) },
      $unset: { serverBotPid: "" },
    });
    await serverLog(userId, `Bot stopped (exit ${code ?? 0})`, cleanExit ? "info" : "error");

    if (cleanExit && spawnParams.has(userId)) {
      // Reschedule: wait commentIntervalMin–commentIntervalMax minutes then re-spawn
      const user = await users().findOne({ _id: userId }).catch(() => null);
      const minM = user?.commentIntervalMin ?? 45;
      const maxM = user?.commentIntervalMax ?? 90;
      const ms = (Math.floor(Math.random() * (maxM - minM + 1)) + minM) * 60 * 1000;
      const nextRunAtMs = Date.now() + ms;
      const nextRunAt = new Date(nextRunAtMs);
      await serverLog(userId, `Next session scheduled in ${Math.round(ms / 60000)} min (at ${nextRunAt.toLocaleTimeString()})`);
      broadcastStatus(userId, "scheduled", nextRunAtMs);
      await users().updateOne({ _id: userId }, {
        $set: { serverBotStatus: "scheduled", serverBotNextRunAt: nextRunAt },
        $unset: { serverBotPid: "" },
      });
      scheduleResume(userId, nextRunAtMs);

      // Schedule engagement check in the middle of the wait window (plus ±10% jitter)
      const savedParams = spawnParams.get(userId);
      if (savedParams && ms > 20 * 60 * 1000) { // only if wait is >20 min
        const midMs = ms * 0.5 + (Math.random() - 0.5) * ms * 0.2; // 40–60% of wait window
        if (engagementTimers.has(userId)) clearTimeout(engagementTimers.get(userId)!);
        const et = setTimeout(async () => {
          engagementTimers.delete(userId);
          await spawnEngagementForUser(userId, savedParams).catch(() => {});
        }, midMs);
        engagementTimers.set(userId, et);
        await serverLog(userId, `[engagement] Auto-check scheduled in ${Math.round(midMs / 60000)} min`);
      }
    } else {
      broadcastStatus(userId, "stopped");
      spawnParams.delete(userId);
    }
  });

  return child;
}

// POST /api/remote-bot/start
remoteBotRouter.post("/start", async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthRequest).userId;
    const user = await users().findOne({ _id: userId });
    if (!user) { res.status(404).json({ error: "User not found" }); return; }
    if (!user.runOnServer) { res.status(403).json({ error: "runOnServer not enabled for this user" }); return; }
    if (runningBots.has(userId)) { res.status(409).json({ error: "Bot already running" }); return; }

    const { token } = req.body as { token: string };
    if (!token) { res.status(400).json({ error: "token required" }); return; }

    const cookiesX = (user as Record<string, unknown>).serverCookiesX as unknown[] | undefined;
    const cookiesInsta = (user as Record<string, unknown>).serverCookiesInstagram as unknown[] | undefined;

    // Require cookies for each platform that is enabled in app config — but we don't
    // have appConfig here, so just require at least one set and pass both if present.
    if (!cookiesX?.length && !cookiesInsta?.length) {
      res.status(400).json({ error: "No cookies stored. Upload cookies first." });
      return;
    }

    const workerPath = resolveWorkerPath();
    const appPath = resolveAppPath();
    const backendUrl = process.env.BACKEND_URL ?? `http://localhost:${process.env.PORT ?? 3000}`;

    // Cancel any pending reschedule
    const existing = scheduleTimers.get(userId);
    if (existing) { clearTimeout(existing); scheduleTimers.delete(userId); }

    const params: SpawnParams = { token, workerPath, appPath, backendUrl };
    const child = await doSpawnBotAsync(userId, params);
    runningBots.set(userId, child);

    await serverLog(userId, `Bot spawned — pid ${child.pid}, worker: ${workerPath}, backendUrl: ${backendUrl}`);
    broadcastStatus(userId, "running");
    await users().updateOne({ _id: userId }, {
      $set: {
        serverBotStatus: "running",
        serverBotStartedAt: new Date(),
        serverBotToken: token,
        ...(child.pid !== undefined ? { serverBotPid: child.pid } : {}),
      },
      $unset: { serverBotLastError: "", serverBotNextRunAt: "", loginExpiredPlatforms: "" },
    });

    res.json({ ok: true, pid: child.pid });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// POST /api/remote-bot/stop
remoteBotRouter.post("/stop", async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthRequest).userId;
    // Cancel any pending reschedule
    const timer = scheduleTimers.get(userId);
    if (timer) { clearTimeout(timer); scheduleTimers.delete(userId); }
    spawnParams.delete(userId);

    const child = runningBots.get(userId);
    // Remove immediately so a subsequent /start isn't blocked waiting for exit
    runningBots.delete(userId);
    if (child) {
      try { child.kill("SIGTERM"); } catch { /* ignore */ }
    }
    await users().updateOne({ _id: userId }, { $set: { serverBotStatus: "idle" }, $unset: { serverBotPid: "", serverBotNextRunAt: "", serverBotToken: "" } });
    await serverLog(userId, "Bot stopped by user request");
    broadcastStatus(userId, "stopped");
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// GET /api/remote-bot/status
remoteBotRouter.get("/status", async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthRequest).userId;
    const user = await users().findOne({ _id: userId });
    const running = runningBots.has(userId);
    res.json({
      running,
      status: user?.serverBotStatus ?? "idle",
      platform: user?.serverBotPlatform ?? null,
      startedAt: user?.serverBotStartedAt ?? null,
      lastError: user?.serverBotLastError ?? null,
    });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// GET /api/remote-bot/logs  — SSE stream
remoteBotRouter.get("/logs", (req: Request, res: Response) => {
  const userId = (req as AuthRequest).userId;
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders();

  // Register client BEFORE flushing buffer so no message can arrive in between
  if (!sseClients.has(userId)) sseClients.set(userId, new Set());
  sseClients.get(userId)!.add(res);

  // Flush buffered payloads so late-connecting clients see everything from this session
  const buffered = logBuffers.get(userId) ?? [];
  for (const payload of buffered) {
    try { res.write(`data: ${payload}\n\n`); } catch { /* ignore */ }
  }

  req.on("close", () => {
    sseClients.get(userId)?.delete(res);
  });
});

/**
 * Called once at server startup. Re-spawns or reschedules bots that were
 * running/scheduled when the server last shut down.
 */
export async function recoverBots(): Promise<void> {
  const workerPath = resolveWorkerPath();
  const appPath = resolveAppPath();
  const backendUrl = process.env.BACKEND_URL ?? `http://localhost:${process.env.PORT ?? 3000}`;

  const stale = await users().find({
    runOnServer: true,
    serverBotStatus: { $in: ["running", "scheduled"] },
    serverBotToken: { $exists: true, $ne: "" },
  }).toArray().catch(() => []);

  for (const user of stale) {
    const userId = user._id as string;
    const token = (user as Record<string, unknown>).serverBotToken as string;
    if (!token) continue;

    // Skip if already running in this process (shouldn't happen, but be safe)
    if (runningBots.has(userId)) continue;

    // Skip if a recovery was attempted very recently (< 2 min) — prevents rapid crash-loop spawning
    const recoveredAt = (user as Record<string, unknown>).serverBotRecoveredAt as Date | undefined;
    if (recoveredAt && Date.now() - recoveredAt.getTime() < 2 * 60 * 1000) {
      console.log(`[remote-bot] Skipping recovery for ${userId} — last recovery was ${Math.round((Date.now() - recoveredAt.getTime()) / 1000)}s ago`);
      continue;
    }

    // Stamp recovery time immediately so a rapid restart won't spawn a second one
    await users().updateOne({ _id: userId }, { $set: { serverBotRecoveredAt: new Date() } }).catch(() => {});

    const status = user.serverBotStatus as string;
    const nextRunAt = (user as Record<string, unknown>).serverBotNextRunAt as Date | undefined;

    const params: SpawnParams = { token, workerPath, appPath, backendUrl };

    if (status === "running") {
      // Bot was running — restart immediately
      await serverLog(userId, "Server restarted — resuming bot session.");
      const child = await doSpawnBotAsync(userId, params);
      runningBots.set(userId, child);
      broadcastStatus(userId, "running");
      await users().updateOne({ _id: userId }, {
        $set: { serverBotStatus: "running", serverBotStartedAt: new Date(), ...(child.pid !== undefined ? { serverBotPid: child.pid } : {}) },
        $unset: { serverBotLastError: "" },
      });
    } else if (status === "scheduled") {
      // Bot was waiting for next session — restore the schedule
      const nextMs = nextRunAt ? nextRunAt.getTime() : Date.now();
      const remainingSec = Math.max(0, Math.round((nextMs - Date.now()) / 1000));
      spawnParams.set(userId, params);
      if (remainingSec > 0) {
        await serverLog(userId, `Server restarted — next session in ${Math.round(remainingSec / 60)} min (resuming schedule).`);
        broadcastStatus(userId, "scheduled", nextMs);
        scheduleResume(userId, nextMs);
      } else {
        // Overdue — run now
        await serverLog(userId, "Server restarted — scheduled session overdue, starting now.");
        const child = await doSpawnBotAsync(userId, params);
        runningBots.set(userId, child);
        broadcastStatus(userId, "running");
        await users().updateOne({ _id: userId }, {
          $set: { serverBotStatus: "running", serverBotStartedAt: new Date(), ...(child.pid !== undefined ? { serverBotPid: child.pid } : {}) },
          $unset: { serverBotLastError: "", serverBotNextRunAt: "" },
        });
      }
    }
  }

  if (stale.length > 0) {
    console.log(`[remote-bot] Recovered ${stale.length} bot(s) after server restart.`);
  }
}

/** Start a bot for any userId — called from admin routes. */
export async function startBotForUser(userId: string, token?: string): Promise<void> {
  const user = await users().findOne({ _id: userId });
  if (!user) throw new Error("User not found");
  if (!user.runOnServer) throw new Error("runOnServer not enabled for this user");
  if (runningBots.has(userId)) throw new Error("Bot already running");

  const cookiesX = (user as Record<string, unknown>).serverCookiesX as unknown[] | undefined;
  const cookiesInsta = (user as Record<string, unknown>).serverCookiesInstagram as unknown[] | undefined;
  if (!cookiesX?.length && !cookiesInsta?.length) throw new Error("No cookies stored. Upload cookies first.");

  const existing = scheduleTimers.get(userId);
  if (existing) { clearTimeout(existing); scheduleTimers.delete(userId); }

  // Use provided token, stored token, or generate a fresh one
  const resolvedToken = token
    ?? ((user as Record<string, unknown>).serverBotToken as string | undefined)
    ?? generateTokenForUser(userId);

  const workerPath = resolveWorkerPath();
  const appPath = resolveAppPath();
  const backendUrl = process.env.BACKEND_URL ?? `http://localhost:${process.env.PORT ?? 3000}`;

  const params: SpawnParams = { token: resolvedToken, workerPath, appPath, backendUrl };
  const child = await doSpawnBotAsync(userId, params);
  runningBots.set(userId, child);

  await serverLog(userId, `Bot spawned by admin — pid ${child.pid}`);
  broadcastStatus(userId, "running");
  await users().updateOne({ _id: userId }, {
    $set: { serverBotStatus: "running", serverBotStartedAt: new Date(), serverBotToken: resolvedToken, ...(child.pid !== undefined ? { serverBotPid: child.pid } : {}) },
    $unset: { serverBotLastError: "", serverBotNextRunAt: "", loginExpiredPlatforms: "" },
  });
}

/** Stop a bot for any userId — called from admin routes. */
export async function stopBotForUser(userId: string): Promise<void> {
  const timer = scheduleTimers.get(userId);
  if (timer) { clearTimeout(timer); scheduleTimers.delete(userId); }
  const et = engagementTimers.get(userId);
  if (et) { clearTimeout(et); engagementTimers.delete(userId); }
  spawnParams.delete(userId);

  const engChild = runningEngagement.get(userId);
  runningEngagement.delete(userId);
  if (engChild) { try { engChild.kill("SIGTERM"); } catch { /* ignore */ } }

  const child = runningBots.get(userId);
  runningBots.delete(userId);
  if (child) { try { child.kill("SIGTERM"); } catch { /* ignore */ } }

  await users().updateOne({ _id: userId }, { $set: { serverBotStatus: "idle" }, $unset: { serverBotPid: "", serverBotNextRunAt: "", serverBotToken: "" } });
  await serverLog(userId, "Bot stopped by admin");
  broadcastStatus(userId, "stopped");
}
