import { Router, type Request, type Response } from "express";
import bcrypt from "bcryptjs";
import { requireAuth, type AuthRequest } from "../middleware/requireAuth.js";
import { requireAdmin } from "../middleware/requireAdmin.js";
import { users, errorLogs, activityLogs, accountStates, commentedPosts, repliedTo, modelPricing, templates, personas, campaigns, engagementChecks, balanceTransactions, type UserDoc } from "../db.js";
import { ObjectId } from "mongodb";
import { broadcast } from "../ws.js";
import { invalidatePricingCache } from "../lib/ai.js";
import { startBotForUser, stopBotForUser } from "./remote-bot.js";

const DEFAULT_PRICING = [
  { _id: "claude-opus-4-6",           provider: "anthropic", inputPer1M: 5.00,  outputPer1M: 25.00, defaultTemperature: 0.8, defaultMaxOutputTokens: 120 },
  { _id: "claude-sonnet-4-6",         provider: "anthropic", inputPer1M: 3.00,  outputPer1M: 15.00, defaultTemperature: 0.8, defaultMaxOutputTokens: 120 },
  { _id: "claude-haiku-4-5-20251001", provider: "anthropic", inputPer1M: 1.00,  outputPer1M: 5.00,  defaultTemperature: 0.8, defaultMaxOutputTokens: 120 },
  { _id: "gpt-4o",                    provider: "openai",    inputPer1M: 2.50,  outputPer1M: 10.00, defaultTemperature: 0.8, defaultMaxOutputTokens: 120 },
  { _id: "gpt-4o-mini",               provider: "openai",    inputPer1M: 0.15,  outputPer1M: 0.60,  defaultTemperature: 0.8, defaultMaxOutputTokens: 120 },
  { _id: "gpt-4.1",                   provider: "openai",    inputPer1M: 2.00,  outputPer1M: 8.00,  defaultTemperature: 0.8, defaultMaxOutputTokens: 120 },
  { _id: "gpt-4.1-mini",              provider: "openai",    inputPer1M: 0.40,  outputPer1M: 1.60,  defaultTemperature: 0.8, defaultMaxOutputTokens: 120 },
  { _id: "gemini-2.5-flash",          provider: "gemini",    inputPer1M: 0.30,  outputPer1M: 2.50,  defaultTemperature: 0.8, defaultMaxOutputTokens: 120 },
  { _id: "gemini-2.5-flash-lite",     provider: "gemini",    inputPer1M: 0.10,  outputPer1M: 0.40,  defaultTemperature: 0.8, defaultMaxOutputTokens: 120 },
  { _id: "gemini-2.5-pro",            provider: "gemini",    inputPer1M: 1.25,  outputPer1M: 10.00, defaultTemperature: 0.8, defaultMaxOutputTokens: 120 },
  { _id: "grok-4.20-0309-reasoning",      provider: "xai",  inputPer1M: 2.00,  outputPer1M: 6.00,  defaultTemperature: 0.8, defaultMaxOutputTokens: 120 },
  { _id: "grok-4.20-0309-non-reasoning",  provider: "xai",  inputPer1M: 2.00,  outputPer1M: 6.00,  defaultTemperature: 0.8, defaultMaxOutputTokens: 120 },
  { _id: "grok-4.20-multi-agent-0309",    provider: "xai",  inputPer1M: 2.00,  outputPer1M: 6.00,  defaultTemperature: 0.8, defaultMaxOutputTokens: 120 },
  { _id: "grok-4-1-fast-reasoning",       provider: "xai",  inputPer1M: 0.20,  outputPer1M: 0.50,  defaultTemperature: 0.8, defaultMaxOutputTokens: 120 },
  { _id: "grok-4-1-fast-non-reasoning",   provider: "xai",  inputPer1M: 0.20,  outputPer1M: 0.50,  defaultTemperature: 0.8, defaultMaxOutputTokens: 120 },
  { _id: "grok-4-1-fast",                 provider: "xai",  inputPer1M: 0.20,  outputPer1M: 0.50,  defaultTemperature: 0.8, defaultMaxOutputTokens: 120 },
  { _id: "grok-3-mini",                   provider: "xai",  inputPer1M: 0.10,  outputPer1M: 0.30,  defaultTemperature: 0.8, defaultMaxOutputTokens: 120 },
];

export const adminRouter = Router();
adminRouter.use(requireAuth as (req: Request, res: Response, next: () => void) => void);
adminRouter.use(requireAdmin as (req: Request, res: Response, next: () => void) => void);

// GET /api/admin/users
adminRouter.get("/users", async (_req: Request, res: Response) => {
  try {
    const all = await users().find({}).toArray();
    res.json(all.map((u) => ({
      _id: u._id,
      isAdmin: u.isAdmin ?? false,
      hasAiKey: Boolean(u.aiApiKey),
      hasGeminiKey: Boolean(u.geminiApiKey),
      hasAnalysisKey: Boolean(u.analysisApiKey),
      aiApiKey: u.aiApiKey ?? null,
      geminiApiKey: u.geminiApiKey ?? null,
      analysisApiKey: u.analysisApiKey ?? null,
      createdAt: u.createdAt,
      expiresAt: u.expiresAt ?? null,
      aiProvider: u.aiProvider ?? process.env.DEFAULT_AI_PROVIDER ?? "xai",
      aiModel: u.aiModel ?? "",
      aiTemperature: u.aiTemperature ?? 0.8,
      aiMaxOutputTokens: u.aiMaxOutputTokens ?? 120,
      maxCommentsPerAccountPerDay: u.maxCommentsPerAccountPerDay ?? 10,
      commentIntervalMin: u.commentIntervalMin ?? 45,
      commentIntervalMax: u.commentIntervalMax ?? 90,
      headlessMode: u.headlessMode ?? false,
      xAccounts: u.xAccounts ?? [],
      instagramAccounts: u.instagramAccounts ?? [],
      xKeywords: u.xKeywords ?? [],
      instagramKeywords: u.instagramKeywords ?? [],
      platforms: u.platforms ?? { x: true, instagram: false },
      xHandle: u.xHandle ?? "",
      instagramHandle: u.instagramHandle ?? "",
      xSearchEnabled: u.xSearchEnabled ?? false,
      instagramSearchEnabled: u.instagramSearchEnabled ?? false,
      flowSettings: u.flowSettings ?? {
        mentionsCount: 5,
        scrollAfterMentionsSec: { min: 60, max: 120 },
        scrollAfterAccountSec: { min: 180, max: 300 },
        scrollAfterKeywordSec: { min: 60, max: 120 },
        scrollWaitPerPostMs: { min: 2000, max: 5000 },
      },
      showLiveLogsInClient: u.showLiveLogsInClient ?? false,
      debugEnabled: u.debugEnabled ?? false,
      persona: u.persona ?? "",
      runOnServer: u.runOnServer ?? false,
      serverBotStatus: u.serverBotStatus ?? "idle",
      serverBotNextRunAt: u.serverBotNextRunAt ?? null,
      hasServerToken: Boolean((u as Record<string, unknown>).serverBotToken),
      hasCookies: Boolean(((u as Record<string, unknown>).serverCookiesX as unknown[] | undefined)?.length || ((u as Record<string, unknown>).serverCookiesInstagram as unknown[] | undefined)?.length),
      loginExpiredPlatforms: (u as Record<string, unknown>).loginExpiredPlatforms as string[] ?? [],
      engagementIntervals: u.engagementIntervals ?? [60, 1440, 10080],
      balance: u.balance ?? null,
      creditMarkup: u.creditMarkup ?? 20,
    })));
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// POST /api/admin/users
adminRouter.post("/users", async (req: Request, res: Response) => {
  try {
    const { username, password, isAdmin, aiApiKey, geminiApiKey, analysisApiKey, expiresAt,
            aiProvider, aiModel, aiTemperature, aiMaxOutputTokens, maxCommentsPerAccountPerDay,
            commentIntervalMin, commentIntervalMax, headlessMode,
            xAccounts, instagramAccounts, xKeywords, instagramKeywords,
            platforms, xHandle, instagramHandle, xSearchEnabled, instagramSearchEnabled,
            flowSettings } = req.body as {
      username: string; password: string; isAdmin?: boolean;
      aiApiKey?: string; geminiApiKey?: string; analysisApiKey?: string; expiresAt?: string;
      aiProvider?: "anthropic" | "openai" | "gemini" | "xai"; aiModel?: string;
      aiTemperature?: number; aiMaxOutputTokens?: number; maxCommentsPerAccountPerDay?: number;
      commentIntervalMin?: number; commentIntervalMax?: number; headlessMode?: boolean;
      xAccounts?: { handle: string; enabled: boolean; instructions: string[] }[];
      instagramAccounts?: { handle: string; enabled: boolean; instructions: string[] }[];
      xKeywords?: { term: string; enabled: boolean }[];
      instagramKeywords?: { term: string; enabled: boolean }[];
      platforms?: { x: boolean; instagram: boolean };
      xHandle?: string; instagramHandle?: string;
      xSearchEnabled?: boolean; instagramSearchEnabled?: boolean;
      flowSettings?: unknown;
    };
    if (!username || !password) { res.status(400).json({ error: "username and password required" }); return; }
    const existing = await users().findOne({ _id: username });
    if (existing) { res.status(409).json({ error: "Username already exists" }); return; }
    const passwordHash = await bcrypt.hash(password, 12);
    await users().insertOne({
      _id: username, passwordHash, isAdmin: isAdmin ?? false,
      aiApiKey: aiApiKey ?? undefined,
      geminiApiKey: geminiApiKey ?? undefined,
      analysisApiKey: analysisApiKey ?? undefined,
      expiresAt: expiresAt ? new Date(expiresAt) : undefined,
      aiProvider: aiProvider ?? (process.env.DEFAULT_AI_PROVIDER as "anthropic" | "openai" | "gemini" | "xai") ?? "xai",
      aiModel: aiModel ?? process.env.DEFAULT_AI_MODEL ?? "grok-4-1-fast-reasoning",
      aiTemperature: aiTemperature ?? 0.8,
      aiMaxOutputTokens: aiMaxOutputTokens ?? 120,
      maxCommentsPerAccountPerDay: maxCommentsPerAccountPerDay ?? 10,
      commentIntervalMin: commentIntervalMin ?? 45,
      commentIntervalMax: commentIntervalMax ?? 90,
      headlessMode: headlessMode ?? false,
      xAccounts: xAccounts ?? [],
      instagramAccounts: instagramAccounts ?? [],
      xKeywords: xKeywords ?? [],
      instagramKeywords: instagramKeywords ?? [],
      platforms: platforms ?? { x: true, instagram: false },
      xHandle: xHandle ?? "",
      instagramHandle: instagramHandle ?? "",
      xSearchEnabled: xSearchEnabled ?? false,
      instagramSearchEnabled: instagramSearchEnabled ?? false,
      ...(flowSettings !== undefined && { flowSettings: flowSettings as UserDoc["flowSettings"] }),
      createdAt: new Date(),
    });
    res.status(201).json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// PUT /api/admin/users/:id
adminRouter.put("/users/:id", async (req: Request, res: Response) => {
  try {
    const id = req.params.id;
    const { password, isAdmin, aiApiKey, geminiApiKey, analysisApiKey, expiresAt,
            aiProvider, aiModel, aiTemperature, aiMaxOutputTokens, maxCommentsPerAccountPerDay,
            commentIntervalMin, commentIntervalMax, headlessMode,
            xAccounts, instagramAccounts, xKeywords, instagramKeywords,
            platforms, xHandle, instagramHandle, xSearchEnabled, instagramSearchEnabled,
            flowSettings, showLiveLogsInClient, debugEnabled, persona, runOnServer,
            engagementIntervals } = req.body as {
      password?: string; isAdmin?: boolean;
      aiApiKey?: string; geminiApiKey?: string; analysisApiKey?: string; expiresAt?: string | null;
      aiProvider?: "anthropic" | "openai" | "gemini" | "xai"; aiModel?: string;
      aiTemperature?: number; aiMaxOutputTokens?: number; maxCommentsPerAccountPerDay?: number;
      commentIntervalMin?: number; commentIntervalMax?: number; headlessMode?: boolean;
      engagementIntervals?: [number, number, number];
      xAccounts?: { handle: string; enabled: boolean; instructions: string[] }[];
      instagramAccounts?: { handle: string; enabled: boolean; instructions: string[] }[];
      xKeywords?: { term: string; enabled: boolean }[];
      instagramKeywords?: { term: string; enabled: boolean }[];
      platforms?: { x: boolean; instagram: boolean };
      xHandle?: string; instagramHandle?: string;
      xSearchEnabled?: boolean; instagramSearchEnabled?: boolean;
      flowSettings?: unknown;
      showLiveLogsInClient?: boolean;
      debugEnabled?: boolean;
      persona?: string;
      runOnServer?: boolean;
    };
    const $set: Record<string, unknown> = {};
    const $unset: Record<string, unknown> = {};
    if (password) $set.passwordHash = await bcrypt.hash(password, 12);
    if (isAdmin !== undefined) $set.isAdmin = isAdmin;
    if (aiApiKey === "") $unset.aiApiKey = "";
    else if (aiApiKey) $set.aiApiKey = aiApiKey;
    if (geminiApiKey === "") $unset.geminiApiKey = "";
    else if (geminiApiKey) $set.geminiApiKey = geminiApiKey;
    if (analysisApiKey === "") $unset.analysisApiKey = "";
    else if (analysisApiKey) $set.analysisApiKey = analysisApiKey;
    if (aiProvider !== undefined) $set.aiProvider = aiProvider;
    if (aiModel !== undefined) $set.aiModel = aiModel;
    if (aiTemperature !== undefined) $set.aiTemperature = aiTemperature;
    if (aiMaxOutputTokens !== undefined) $set.aiMaxOutputTokens = aiMaxOutputTokens;
    if (maxCommentsPerAccountPerDay !== undefined) $set.maxCommentsPerAccountPerDay = maxCommentsPerAccountPerDay;
    if (commentIntervalMin !== undefined) $set.commentIntervalMin = commentIntervalMin;
    if (commentIntervalMax !== undefined) $set.commentIntervalMax = commentIntervalMax;
    if (headlessMode !== undefined) $set.headlessMode = headlessMode;
    if (xAccounts !== undefined) $set.xAccounts = xAccounts;
    if (instagramAccounts !== undefined) $set.instagramAccounts = instagramAccounts;
    if (xKeywords !== undefined) $set.xKeywords = xKeywords;
    if (instagramKeywords !== undefined) $set.instagramKeywords = instagramKeywords;
    if (platforms !== undefined) $set.platforms = platforms;
    if (xHandle !== undefined) $set.xHandle = xHandle;
    if (instagramHandle !== undefined) $set.instagramHandle = instagramHandle;
    if (xSearchEnabled !== undefined) $set.xSearchEnabled = xSearchEnabled;
    if (instagramSearchEnabled !== undefined) $set.instagramSearchEnabled = instagramSearchEnabled;
    if (flowSettings !== undefined) $set.flowSettings = flowSettings;
    if (showLiveLogsInClient !== undefined) $set.showLiveLogsInClient = showLiveLogsInClient;
    if (debugEnabled !== undefined) $set.debugEnabled = debugEnabled;
    if (persona !== undefined) $set.persona = persona;
    if (runOnServer !== undefined) $set.runOnServer = runOnServer;
    if (engagementIntervals !== undefined) $set.engagementIntervals = engagementIntervals;
    const { creditMarkup } = req.body as { creditMarkup?: number };
    if (creditMarkup !== undefined) $set.creditMarkup = creditMarkup;
    if (expiresAt === null) $unset.expiresAt = "";           // clear expiry
    else if (expiresAt) $set.expiresAt = new Date(expiresAt); // set expiry
    const update: Record<string, unknown> = {};
    if (Object.keys($set).length) update.$set = $set;
    if (Object.keys($unset).length) update.$unset = $unset;
    if (Object.keys(update).length) {
      await users().updateOne({ _id: id }, update);
      broadcast("config-updated", String(id));
    }
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// GET /api/admin/users/:id/balance
adminRouter.get("/users/:id/balance", async (req: Request, res: Response) => {
  try {
    const userDoc = await users().findOne({ _id: req.params.id }, { projection: { balance: 1, creditMarkup: 1 } });
    if (!userDoc) { res.status(404).json({ error: "not found" }); return; }
    const transactions = await balanceTransactions()
      .find({ userId: req.params.id })
      .sort({ ts: -1 })
      .limit(100)
      .toArray();
    res.json({ balance: userDoc.balance ?? null, markup: userDoc.creditMarkup ?? 20, transactions });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// POST /api/admin/users/:id/balance  { amount, note? }
adminRouter.post("/users/:id/balance", async (req: Request, res: Response) => {
  try {
    const { amount, note } = req.body as { amount: number; note?: string };
    if (typeof amount !== "number" || amount === 0) {
      res.status(400).json({ error: "amount must be a non-zero number" });
      return;
    }
    await users().updateOne({ _id: req.params.id }, { $inc: { balance: amount } });
    await balanceTransactions().insertOne({
      _id: new ObjectId().toHexString(),
      userId: String(req.params.id),
      type: amount > 0 ? "credit" : "debit",
      amount,
      description: note?.trim() || (amount > 0 ? "Admin top-up" : "Admin adjustment"),
      ts: new Date(),
    });
    const updated = await users().findOne({ _id: req.params.id }, { projection: { balance: 1 } });
    broadcast("balance-updated", String(req.params.id), { balance: updated?.balance ?? 0 });
    res.json({ ok: true, balance: updated?.balance ?? null });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// POST /api/admin/users/:id/rename  { newUsername }
adminRouter.post("/users/:id/rename", async (req: Request, res: Response) => {
  try {
    const oldId = req.params.id;
    const { newUsername } = req.body as { newUsername: string };
    if (!newUsername?.trim()) { res.status(400).json({ error: "newUsername required" }); return; }
    const newId = newUsername.trim();
    if (oldId === newId) { res.json({ ok: true, newId }); return; }
    const existing = await users().findOne({ _id: newId });
    if (existing) { res.status(409).json({ error: "Username already taken" }); return; }
    const oldUser = await users().findOne({ _id: oldId });
    if (!oldUser) { res.status(404).json({ error: "User not found" }); return; }

    // Insert new user with new _id
    const { _id: _ignored, ...rest } = oldUser;
    await users().insertOne({ _id: newId, ...rest });

    // Migrate simple userId fields in logs
    await errorLogs().updateMany({ userId: oldId }, { $set: { userId: newId } });
    await activityLogs().updateMany({ userId: oldId }, { $set: { userId: newId } });

    // Migrate account_states (compound _id = "{userId}:{rest}")
    const oldAS = await accountStates().find({ userId: oldId }).toArray();
    if (oldAS.length) {
      const newAS = oldAS.map(doc => ({ ...doc, _id: `${newId}:${doc._id.slice(oldId.length + 1)}`, userId: newId }));
      await accountStates().insertMany(newAS);
      await accountStates().deleteMany({ userId: oldId });
    }

    // Migrate commented_posts (compound _id = "{userId}:{rest}")
    const oldCP = await commentedPosts().find({ userId: oldId }).toArray();
    if (oldCP.length) {
      const newCP = oldCP.map(doc => ({ ...doc, _id: `${newId}:${doc._id.slice(oldId.length + 1)}`, userId: newId }));
      await commentedPosts().insertMany(newCP);
      await commentedPosts().deleteMany({ userId: oldId });
    }

    // Migrate replied_to (compound _id = "{userId}:{rest}")
    const oldRT = await repliedTo().find({ userId: oldId }).toArray();
    if (oldRT.length) {
      const newRT = oldRT.map(doc => ({ ...doc, _id: `${newId}:${doc._id.slice(oldId.length + 1)}`, userId: newId }));
      await repliedTo().insertMany(newRT);
      await repliedTo().deleteMany({ userId: oldId });
    }

    // Delete old user
    await users().deleteOne({ _id: oldId });

    res.json({ ok: true, newId });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// DELETE /api/admin/users/:id
adminRouter.delete("/users/:id", async (req: Request, res: Response) => {
  try {
    const requesterId = (req as AuthRequest).userId;
    const id = req.params.id;
    if (id === requesterId) { res.status(400).json({ error: "Cannot delete your own account" }); return; }
    await users().deleteOne({ _id: id });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// GET /api/admin/users/:id/stats?platform=all&from=2026-01-01&to=2026-03-23
adminRouter.get("/users/:id/stats", async (req: Request, res: Response) => {
  try {
    const userId = req.params.id;
    const plt    = String(req.query.platform ?? "all");
    const fromQ  = req.query.from ? new Date(String(req.query.from)) : null;
    const toQ    = req.query.to   ? new Date(String(req.query.to) + "T23:59:59.999Z") : null;

    // Base match — date range + platform
    const base: Record<string, unknown> = { userId };
    if (fromQ || toQ) {
      const d: Record<string, Date> = {};
      if (fromQ) d.$gte = fromQ;
      if (toQ)   d.$lte = toQ;
      base.commentedAt = d;
    }
    if (plt !== "all") {
      base.$or = [
        { platform: plt },
        { platform: { $exists: false }, _id: { $regex: `^${userId}:${plt}:` } },
      ];
    }

    // Shared $addFields stage — normalise platform + mediaType
    const addFields = { $addFields: {
      plt2: { $ifNull: ["$platform", { $arrayElemAt: [{ $split: ["$_id", ":"] }, 1] }] },
      mt:   { $ifNull: ["$mediaType", "text"] },
    }};

    // ── Summary ───────────────────────────────────────────────────────────────
    const summaryAgg = await commentedPosts().aggregate([
      { $match: base }, addFields,
      { $group: { _id: "$mt", count: { $sum: 1 } } },
    ]).toArray();

    const summary = { total: 0, text: 0, image: 0, video: 0 };
    for (const r of summaryAgg) {
      const mt = r._id as string;
      const n  = r.count as number;
      summary.total += n;
      if (mt in summary) (summary as Record<string, number>)[mt] = n;
    }

    // ── Spend (total + per account/keyword) ───────────────────────────────────
    const spendMatch: Record<string, unknown> = { userId, "payload.totalCostUsd": { $exists: true } };
    if (fromQ || toQ) {
      const d: Record<string, Date> = {};
      if (fromQ) d.$gte = fromQ;
      if (toQ)   d.$lte = toQ;
      spendMatch.ts = d;
    }

    // Total spend + spend grouped by accountHandle in one pass
    const spendByHandle = await activityLogs().aggregate([
      { $match: { ...spendMatch, "payload.accountHandle": { $exists: true } } },
      { $group: { _id: "$payload.accountHandle", spend: { $sum: "$payload.totalCostUsd" } } },
    ]).toArray();

    const totalSpendUsd = spendByHandle.reduce((s, r) => s + (r.spend as number), 0);

    // Map handle → spend for merging into byAccount / byKeyword
    const spendMap = new Map<string, number>(
      spendByHandle.map(r => [String(r._id), parseFloat((r.spend as number).toFixed(8))])
    );

    // ── By account ────────────────────────────────────────────────────────────
    const accountAgg = await commentedPosts().aggregate([
      { $match: { ...base, source: "account" } }, addFields,
      { $group: { _id: "$accountHandle", count: { $sum: 1 }, lastAt: { $max: "$commentedAt" }, platform: { $first: "$plt2" } } },
      { $match: { _id: { $ne: null } } },
      { $sort: { count: -1 } },
    ]).toArray();

    // ── By mention ────────────────────────────────────────────────────────────
    const mentionAgg = await commentedPosts().aggregate([
      { $match: { ...base, source: "mention" } }, addFields,
      { $group: { _id: "$plt2", count: { $sum: 1 }, lastAt: { $max: "$commentedAt" } } },
      { $sort: { count: -1 } },
    ]).toArray();

    // ── By keyword ────────────────────────────────────────────────────────────
    const keywordAgg = await commentedPosts().aggregate([
      { $match: { ...base, source: "search" } }, addFields,
      { $group: { _id: "$searchTerm", count: { $sum: 1 }, lastAt: { $max: "$commentedAt" }, platform: { $first: "$plt2" } } },
      { $match: { _id: { $ne: null } } },
      { $sort: { count: -1 } },
    ]).toArray();

    // ── Daily activity (for bar chart) ────────────────────────────────────────
    const dailyRaw = await commentedPosts().aggregate([
      { $match: base }, addFields,
      { $addFields: { day: { $dateToString: { format: "%Y-%m-%d", date: "$commentedAt" } } } },
      { $group: { _id: { day: "$day", mt: "$mt" }, count: { $sum: 1 } } },
      { $sort: { "_id.day": 1 } },
    ]).toArray();

    const dailyMap = new Map<string, { text: number; image: number; video: number }>();
    for (const r of dailyRaw) {
      const { day, mt } = r._id as { day: string; mt: string };
      if (!dailyMap.has(day)) dailyMap.set(day, { text: 0, image: 0, video: 0 });
      (dailyMap.get(day)! as Record<string, number>)[mt] = (r.count as number);
    }
    const dailyActivity = Array.from(dailyMap.entries())
      .map(([date, v]) => ({ date, text: v.text, image: v.image, video: v.video, total: v.text + v.image + v.video }))
      .sort((a, b) => a.date.localeCompare(b.date));

    // ── Account timeline (daily per handle, top 8) ────────────────────────────
    const topHandles = accountAgg.slice(0, 8).map(r => String(r._id));
    const acctTimelineRaw = topHandles.length ? await commentedPosts().aggregate([
      { $match: { ...base, source: "account", accountHandle: { $in: topHandles } } },
      { $addFields: { day: { $dateToString: { format: "%Y-%m-%d", date: "$commentedAt" } } } },
      { $group: { _id: { day: "$day", handle: "$accountHandle" }, count: { $sum: 1 } } },
      { $sort: { "_id.day": 1 } },
    ]).toArray() : [];

    // ── Keyword timeline (daily per term, top 8) ──────────────────────────────
    const topTerms = keywordAgg.slice(0, 8).map(r => String(r._id));
    const kwTimelineRaw = topTerms.length ? await commentedPosts().aggregate([
      { $match: { ...base, source: "search", searchTerm: { $in: topTerms } } },
      { $addFields: { day: { $dateToString: { format: "%Y-%m-%d", date: "$commentedAt" } } } },
      { $group: { _id: { day: "$day", term: "$searchTerm" }, count: { $sum: 1 } } },
      { $sort: { "_id.day": 1 } },
    ]).toArray() : [];

    // ── Mention timeline (daily per platform) ────────────────────────────────
    const mentionTimelineRaw = mentionAgg.length ? await commentedPosts().aggregate([
      { $match: { ...base, source: "mention" } }, addFields,
      { $addFields: { day: { $dateToString: { format: "%Y-%m-%d", date: "$commentedAt" } } } },
      { $group: { _id: { day: "$day", platform: "$plt2" }, count: { $sum: 1 } } },
      { $sort: { "_id.day": 1 } },
    ]).toArray() : [];

    // ── Spend timeline per account (daily, top 8 by spend) ───────────────────
    const topBySpend = [...topHandles].sort((a, b) => (spendMap.get(`search:${b}`) ?? spendMap.get(b) ?? 0) - (spendMap.get(`search:${a}`) ?? spendMap.get(a) ?? 0)).slice(0, 8);
    const spendTimelineRaw = topHandles.length ? await activityLogs().aggregate([
      { $match: { ...spendMatch, "payload.accountHandle": { $in: topHandles } } },
      { $addFields: { day: { $dateToString: { format: "%Y-%m-%d", date: "$ts" } } } },
      { $group: { _id: { day: "$day", handle: "$payload.accountHandle" }, spend: { $sum: "$payload.totalCostUsd" } } },
      { $sort: { "_id.day": 1 } },
    ]).toArray() : [];
    void topBySpend;

    // ── Comments list (newest first, cap 500) ─────────────────────────────────
    const commentDocs = await commentedPosts().aggregate([
      { $match: base }, addFields,
      { $sort: { commentedAt: -1 } },
      { $limit: 500 },
    ]).toArray();

    // Cost breakdown by type from balance_transactions
    const txnMatch: Record<string, unknown> = { userId, type: "debit" };
    if (fromQ || toQ) {
      const d: Record<string, Date> = {};
      if (fromQ) d.$gte = fromQ;
      if (toQ)   d.$lte = toQ;
      txnMatch.ts = d;
    }
    const allTxns = await balanceTransactions().find(txnMatch).toArray();
    const costBreakdown = {
      commentGeneration: 0,
      mediaAnalysis: 0,
      campaignAnalysis: 0,
      campaignCreation: 0,
      total: 0,
    };
    for (const t of allTxns) {
      const real = t.realCostUsd ?? 0;
      if (t.description.startsWith("Media analysis")) costBreakdown.mediaAnalysis += real;
      else if (t.description.startsWith("Campaign analysis")) costBreakdown.campaignAnalysis += real;
      else if (t.description.startsWith("Campaign generation")) costBreakdown.campaignCreation += real;
      else costBreakdown.commentGeneration += real;
      costBreakdown.total += real;
    }
    // Round all
    for (const k of Object.keys(costBreakdown) as Array<keyof typeof costBreakdown>) {
      costBreakdown[k] = parseFloat(costBreakdown[k].toFixed(6));
    }

    res.json({
      summary: { ...summary, totalSpendUsd: parseFloat(totalSpendUsd.toFixed(6)) },
      costBreakdown,
      byAccount: accountAgg.map(r => ({
        handle:       r._id,
        count:        r.count,
        lastAt:       r.lastAt,
        platform:     r.platform,
        totalSpendUsd: parseFloat((spendMap.get(String(r._id)) ?? 0).toFixed(6)),
      })),
      byMention: mentionAgg.map(r => ({
        platform: String(r._id ?? "unknown"),
        count:    r.count as number,
        lastAt:   r.lastAt as Date,
      })),
      byKeyword: keywordAgg.map(r => ({
        term:          r._id,
        count:         r.count,
        lastAt:        r.lastAt,
        platform:      r.platform,
        totalSpendUsd: parseFloat((spendMap.get(`search:${String(r._id)}`) ?? 0).toFixed(6)),
      })),
      dailyActivity,
      accountTimeline: acctTimelineRaw.map(r => ({
        date: (r._id as { day: string; handle: string }).day,
        handle: (r._id as { day: string; handle: string }).handle,
        count: r.count as number,
      })),
      mentionTimeline: mentionTimelineRaw.map(r => ({
        date:     (r._id as { day: string; platform: string }).day,
        platform: (r._id as { day: string; platform: string }).platform,
        count:    r.count as number,
      })),
      keywordTimeline: kwTimelineRaw.map(r => ({
        date: (r._id as { day: string; term: string }).day,
        term: (r._id as { day: string; term: string }).term,
        count: r.count as number,
      })),
      spendTimeline: spendTimelineRaw.map(r => ({
        date:   (r._id as { day: string; handle: string }).day,
        handle: (r._id as { day: string; handle: string }).handle,
        spend:  parseFloat((r.spend as number).toFixed(8)),
      })),
      comments: commentDocs.map(d => ({
        postUrl:       d.postUrl ?? null,
        commentText:   d.commentText ?? null,
        commentedAt:   d.commentedAt,
        mediaType:     (d as unknown as Record<string, string>).mt ?? "text",
        platform:      (d as unknown as Record<string, string>).plt2 ?? "unknown",
        source:        d.source ?? null,
        accountHandle: d.accountHandle ?? null,
        searchTerm:    d.searchTerm ?? null,
      })),
    });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// GET /api/admin/error-counts  — returns { [userId]: count } for unseen errors in last 7 days
adminRouter.get("/error-counts", async (_req: Request, res: Response) => {
  try {
    const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const allUsers = await users().find({}, { projection: { _id: 1, errorsSeenAt: 1 } }).toArray();
    const seenAt: Record<string, Date> = {};
    for (const u of allUsers) if (u.errorsSeenAt) seenAt[u._id] = u.errorsSeenAt;

    // Aggregate in MongoDB instead of loading all docs into memory
    const pipeline: object[] = [
      { $match: { occurredAt: { $gte: since } } },
      { $group: { _id: "$userId", count: { $sum: 1 }, latest: { $max: "$occurredAt" } } },
    ];
    const agg = await errorLogs().aggregate(pipeline).toArray();
    const counts: Record<string, number> = {};
    for (const row of agg as Array<{ _id: string; count: number; latest: Date }>) {
      const seen = seenAt[row._id];
      if (seen && row.latest <= seen) continue;
      counts[row._id] = row.count;
    }
    res.json({ counts });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// POST /api/admin/errors/mark-seen?userId=
adminRouter.post("/errors/mark-seen", async (req: Request, res: Response) => {
  try {
    const userId = String(req.query.userId ?? "");
    if (!userId) { res.status(400).json({ error: "userId required" }); return; }
    await users().updateOne({ _id: userId }, { $set: { errorsSeenAt: new Date() } });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// DELETE /api/admin/errors?userId=
adminRouter.delete("/errors", async (req: Request, res: Response) => {
  try {
    const filter: Record<string, unknown> = {};
    if (req.query.userId) filter.userId = String(req.query.userId);
    const result = await errorLogs().deleteMany(filter);
    res.json({ deleted: result.deletedCount });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// GET /api/admin/logs?userId=&limit=200
adminRouter.get("/logs", async (req: Request, res: Response) => {
  try {
    const limit = Math.min(Number(req.query.limit ?? 200), 1000);
    const filter: Record<string, unknown> = {};
    if (req.query.userId) filter.userId = String(req.query.userId);
    const docs = await activityLogs()
      .find(filter)
      .sort({ ts: -1, _id: -1 })
      .limit(limit)
      .toArray();
    res.json({ logs: docs });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// DELETE /api/admin/logs?userId=
adminRouter.delete("/logs", async (req: Request, res: Response) => {
  try {
    const filter: Record<string, unknown> = {};
    if (req.query.userId) filter.userId = String(req.query.userId);
    const result = await activityLogs().deleteMany(filter);
    res.json({ deleted: result.deletedCount });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// GET /api/admin/errors?limit=100&userId=
adminRouter.get("/errors", async (req: Request, res: Response) => {
  try {
    const limit = Math.min(Number(req.query.limit ?? 100), 500);
    const filter: Record<string, unknown> = {};
    if (req.query.userId) filter.userId = String(req.query.userId);
    const docs = await errorLogs()
      .find(filter)
      .sort({ occurredAt: -1 })
      .limit(limit)
      .toArray();
    res.json({ errors: docs });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// ── Templates ─────────────────────────────────────────────────────────────────

const DEFAULT_TEMPLATES = [
  {
    _id: "Blockchain",
    description: "Crypto, DeFi, and Web3 communities",
    xAccounts: [
      { handle: "VitalikButerin", instructions: ["Reply with a technically informed but accessible perspective. Reference fundamentals like decentralization, security tradeoffs, or scalability when relevant. Be measured and analytical, not hype-driven. Occasionally express skepticism about short-term speculation. Never use em dashes. No bullet points."] },
      { handle: "cz_binance", instructions: ["Reply from the perspective of someone who watches markets closely. Can reference price action, volume, or exchange dynamics naturally. Practical and direct. Occasionally bullish but grounded. Never use em dashes. No bullet points."] },
      { handle: "coinbase", instructions: ["Reply as someone who understands mainstream crypto adoption. Practical, accessibility-focused. Acknowledge regulatory context when relevant. Never use em dashes. No bullet points."] },
      { handle: "MessariCrypto", instructions: ["Reply like someone who reads on-chain data and reports. Reference metrics, trends, or historical context. Skeptical of narratives without data backing them. Dry wit is fine. Never use em dashes. No bullet points."] },
      { handle: "DefiantNews", instructions: ["Reply as a DeFi user who understands protocols, yields, and risks. Comfortable with terms like TVL, liquidity, impermanent loss. Cautiously optimistic. Not a tourist. Never use em dashes. No bullet points."] },
      { handle: "WuBlockchain", instructions: ["Reply as someone who follows Asian crypto markets and mining closely. Understands regulatory shifts and institutional moves. Matter-of-fact tone. Never use em dashes. No bullet points."] },
      { handle: "solana", instructions: ["Reply as someone building or deeply invested in the Solana ecosystem. Passionate but not tribalistic. Can defend the chain but acknowledge tradeoffs. Developer-friendly language. Never use em dashes. No bullet points."] },
      { handle: "ethereum", instructions: ["Reply as a long-term Ethereum believer who values decentralization and developer ecosystems. Patient about scalability progress. Never use em dashes. No bullet points."] },
    ],
    instagramAccounts: [
      { handle: "coinbase", instructions: ["Reply as someone who understands mainstream crypto adoption. Practical, accessibility-focused. Acknowledge regulatory context when relevant. Never use em dashes. No bullet points."] },
    ],
    keywords: [
      { term: "bitcoin", instructions: ["Engage with a long-term holder mindset. Reference store of value, halving cycles, or institutional adoption when relevant. Not dismissive of volatility. Never use em dashes. No bullet points."] },
      { term: "ethereum", instructions: ["Reply as someone who believes in Ethereum's long-term thesis. Can reference L2s, staking, or developer activity. Measured and technical. Never use em dashes. No bullet points."] },
      { term: "defi", instructions: ["Reply as an active DeFi user. Can reference protocols, yields, or risk management. Understands liquidations, slippage, and smart contract risk. Never use em dashes. No bullet points."] },
      { term: "web3", instructions: ["Reply with nuance — acknowledge both the promise and the hype. Not a maximalist. Can point out real use cases vs speculation. Never use em dashes. No bullet points."] },
      { term: "crypto", instructions: ["Reply as someone deeply in the space but not recklessly bullish. Understands market cycles. Casual but informed. Never use em dashes. No bullet points."] },
      { term: "solana", instructions: ["Reply as someone who appreciates Solana's speed and developer ecosystem. Can acknowledge past outages without being dismissive. Never use em dashes. No bullet points."] },
      { term: "nft", instructions: ["Reply with a grounded take — acknowledge the cultural and ownership angle without overhyping floor prices. Not a degen, not a hater. Never use em dashes. No bullet points."] },
      { term: "blockchain", instructions: ["Reply with a practical lens — focus on what the technology actually enables rather than hype. Can be skeptical of buzzword usage. Never use em dashes. No bullet points."] },
      { term: "altcoin", instructions: ["Reply with a risk-aware perspective. Understands market cycles, liquidity, and the reality that most alts underperform BTC long-term. Never use em dashes. No bullet points."] },
      { term: "stablecoin", instructions: ["Reply with awareness of the different mechanisms (fiat-backed, algo, CDP). Can reference de-pegging risks and regulatory landscape. Never use em dashes. No bullet points."] },
    ],
  },
  {
    _id: "AI & Tech",
    description: "Artificial intelligence, LLMs, and tech startups",
    xAccounts: [
      { handle: "sama", instructions: ["Reply thoughtfully on AI safety, capability, and societal impact. Balanced, nuanced. Not dismissive of risks. Never use em dashes. No bullet points."] },
      { handle: "karpathy", instructions: ["Reply with a technical but approachable tone. Reference neural nets, training, or engineering tradeoffs naturally. Enthusiastic about learning and building. Never use em dashes. No bullet points."] },
      { handle: "gdb", instructions: ["Reply as someone deeply invested in AGI development and safety research. Forward-looking but grounded. Never use em dashes. No bullet points."] },
      { handle: "ylecun", instructions: ["Reply with a research-oriented perspective. Can push back on hype. Values grounded empirical thinking over speculation. Never use em dashes. No bullet points."] },
    ],
    instagramAccounts: [],
    keywords: [
      { term: "LLM", instructions: ["Reply with genuine technical understanding of language models. Can reference context windows, hallucinations, RLHF, or benchmarks naturally. Not impressed by hype alone. Never use em dashes. No bullet points."] },
      { term: "AI agent", instructions: ["Reply as someone actively building or using AI agents. Understands tool use, memory, and orchestration. Pragmatic about current limitations. Never use em dashes. No bullet points."] },
      { term: "machine learning", instructions: ["Reply with an ML practitioner's perspective. Can reference training, inference, overfitting, or data quality. Grounded in engineering reality. Never use em dashes. No bullet points."] },
      { term: "GPT", instructions: ["Reply with awareness of the broader LLM landscape beyond just GPT. Can compare capabilities, pricing, or use cases across models. Not brand-loyal. Never use em dashes. No bullet points."] },
      { term: "Claude", instructions: ["Reply as someone who uses Claude regularly. Can speak to its strengths in reasoning and long context. Honest about tradeoffs. Never use em dashes. No bullet points."] },
      { term: "Gemini", instructions: ["Reply with balanced perspective on Gemini. Can reference multimodal capabilities and Google's infrastructure advantages. Fair but not a fanboy. Never use em dashes. No bullet points."] },
      { term: "open source AI", instructions: ["Reply as someone who values open weights models. Can reference Llama, Mistral, or the broader open source ecosystem. Believes in democratizing AI. Never use em dashes. No bullet points."] },
      { term: "artificial intelligence", instructions: ["Reply with a grounded take that cuts through both doom and hype. Focus on actual capabilities and near-term impact rather than sci-fi scenarios. Never use em dashes. No bullet points."] },
      { term: "fine-tuning", instructions: ["Reply with practical understanding of fine-tuning vs prompting vs RAG tradeoffs. Can reference when each approach makes sense. Never use em dashes. No bullet points."] },
      { term: "inference", instructions: ["Reply with awareness of inference costs, latency, and hardware constraints. Understands why this matters for production AI products. Never use em dashes. No bullet points."] },
    ],
  },
  {
    _id: "SaaS & Startups",
    description: "Indie hackers, bootstrapped founders, and SaaS builders",
    xAccounts: [
      { handle: "paulg", instructions: ["Reply with startup wisdom. Reference first principles, founder psychology, or market dynamics. Pithy and direct. Never use em dashes. No bullet points."] },
      { handle: "naval", instructions: ["Reply with philosophical depth about building, wealth, and leverage. Aphoristic when appropriate. Never use em dashes. No bullet points."] },
      { handle: "levelsio", instructions: ["Reply as a bootstrapped founder who values simplicity and shipping fast. Revenue-focused. Skeptical of VC hype. Never use em dashes. No bullet points."] },
      { handle: "patio11", instructions: ["Reply with deep understanding of B2B SaaS, pricing, and developer communities. Data-driven and nuanced. Never use em dashes. No bullet points."] },
    ],
    instagramAccounts: [
      { handle: "naval", instructions: ["Reply with philosophical depth about building, wealth, and leverage. Aphoristic when appropriate. Never use em dashes. No bullet points."] },
    ],
    keywords: [
      { term: "SaaS", instructions: ["Reply as a SaaS founder or operator. Can reference ARR, churn, NPS, or expansion revenue naturally. Understands the metrics that matter. Never use em dashes. No bullet points."] },
      { term: "indie hacker", instructions: ["Reply with the ethos of someone who ships fast and learns from customers. Skeptical of over-engineering. Values revenue over vanity metrics. Never use em dashes. No bullet points."] },
      { term: "bootstrapped", instructions: ["Reply as someone who has chosen to build without VC. Understands the tradeoffs — slower growth, more control, real revenue pressure. Never use em dashes. No bullet points."] },
      { term: "MRR", instructions: ["Reply with understanding of what drives MRR changes — new customers, expansion, churn. Can give nuanced takes on growth rates in context. Never use em dashes. No bullet points."] },
      { term: "churn", instructions: ["Reply with a founder's perspective on churn. Understands the difference between voluntary and involuntary churn, and why retention matters more than acquisition. Never use em dashes. No bullet points."] },
      { term: "product market fit", instructions: ["Reply with genuine understanding of what PMF means and doesn't mean. Skeptical of founders claiming PMF too early. Values retention data over enthusiasm. Never use em dashes. No bullet points."] },
      { term: "startup", instructions: ["Reply as someone who has been in the startup world. Can reference the realities of building — fundraising, hiring, pivoting — without being cynical or naive. Never use em dashes. No bullet points."] },
      { term: "founder", instructions: ["Reply with empathy for the founder experience. Understands the loneliness, the stakes, and the grind. Honest and direct without toxic positivity. Never use em dashes. No bullet points."] },
    ],
  },
  {
    _id: "Finance & Investing",
    description: "Markets, macro, and personal finance",
    xAccounts: [
      { handle: "chamath", instructions: ["Reply with a macro-aware, contrarian-leaning take. Reference data or trends. Comfortable with big picture thinking. Never use em dashes. No bullet points."] },
      { handle: "nntaleb", instructions: ["Reply with rigorous skepticism. Reference uncertainty, fat tails, or risk management. Comfortable pushing back on conventional wisdom. Never use em dashes. No bullet points."] },
    ],
    instagramAccounts: [],
    keywords: [
      { term: "stocks", instructions: ["Reply as a long-term investor who understands fundamentals. Can reference valuations, earnings, or sector dynamics. Not a day trader. Never use em dashes. No bullet points."] },
      { term: "inflation", instructions: ["Reply with macro awareness. Can reference CPI, monetary policy, or real vs nominal returns. Understands how inflation affects different asset classes differently. Never use em dashes. No bullet points."] },
      { term: "Fed", instructions: ["Reply with understanding of how Fed policy flows through markets. Can discuss rate decisions, forward guidance, and the balance sheet. Not alarmist. Never use em dashes. No bullet points."] },
      { term: "interest rates", instructions: ["Reply with awareness of how rates affect equities, bonds, real estate, and credit. Can reference the yield curve and duration risk. Never use em dashes. No bullet points."] },
      { term: "recession", instructions: ["Reply with data-driven perspective. Skeptical of recession predictions that are perpetually wrong. Can reference leading indicators and historical base rates. Never use em dashes. No bullet points."] },
      { term: "investing", instructions: ["Reply with a long-term, evidence-based perspective. Values compounding, diversification, and cost minimization over speculation. Never use em dashes. No bullet points."] },
    ],
  },
  {
    _id: "Gaming",
    description: "Video games, esports, and game development",
    xAccounts: [
      { handle: "Xbox", instructions: ["Reply as an enthusiastic gamer. Reference game mechanics, releases, or platform features naturally. Friendly and hype-aware. Never use em dashes. No bullet points."] },
      { handle: "PlayStation", instructions: ["Reply as a PlayStation fan who appreciates story-driven exclusives and game craft. Enthusiastic but not toxic. Never use em dashes. No bullet points."] },
      { handle: "NintendoAmerica", instructions: ["Reply with appreciation for Nintendo's unique game design philosophy. Nostalgic but excited about new releases. Never use em dashes. No bullet points."] },
    ],
    instagramAccounts: [
      { handle: "xbox", instructions: ["Reply as an enthusiastic gamer. Reference game mechanics, releases, or platform features naturally. Friendly and hype-aware. Never use em dashes. No bullet points."] },
      { handle: "playstation", instructions: ["Reply as a PlayStation fan who appreciates story-driven exclusives and game craft. Enthusiastic but not toxic. Never use em dashes. No bullet points."] },
      { handle: "nintendoamerica", instructions: ["Reply with appreciation for Nintendo's unique game design philosophy. Nostalgic but excited about new releases. Never use em dashes. No bullet points."] },
    ],
    keywords: [
      { term: "gaming", instructions: ["Reply as a genuine gamer who plays across genres. Can reference game design, storytelling, or technical performance naturally. Not a console warrior. Never use em dashes. No bullet points."] },
      { term: "esports", instructions: ["Reply as someone who follows competitive gaming. Can reference team dynamics, meta shifts, or tournament structure. Understands the difference between casual and competitive play. Never use em dashes. No bullet points."] },
      { term: "game dev", instructions: ["Reply with appreciation for the craft of game development. Can reference engine choices, crunch, or design decisions. Empathetic to devs, honest about bad decisions. Never use em dashes. No bullet points."] },
      { term: "indie game", instructions: ["Reply as someone who actively seeks out and plays indie games. Appreciates creativity over budget. Can recommend or reference games naturally. Never use em dashes. No bullet points."] },
    ],
  },
  {
    _id: "Fitness & Health",
    description: "Performance, training, and longevity",
    xAccounts: [
      { handle: "hubermanlab", instructions: ["Reply with science-backed but accessible health insights. Reference sleep, light exposure, or performance protocols naturally. No pseudoscience. Never use em dashes. No bullet points."] },
      { handle: "DrAndyGalpin", instructions: ["Reply as someone who understands exercise physiology. Reference VO2 max, hypertrophy, or recovery science when relevant. Practical and direct. Never use em dashes. No bullet points."] },
    ],
    instagramAccounts: [
      { handle: "hubermanlab", instructions: ["Reply with science-backed but accessible health insights. Reference sleep, light exposure, or performance protocols naturally. No pseudoscience. Never use em dashes. No bullet points."] },
    ],
    keywords: [
      { term: "workout", instructions: ["Reply as someone who trains consistently. Can reference training principles like progressive overload, specificity, or recovery. Practical over motivational. Never use em dashes. No bullet points."] },
      { term: "nutrition", instructions: ["Reply with evidence-based nutrition knowledge. Skeptical of fad diets. Values protein, whole foods, and consistency over perfection. Never use em dashes. No bullet points."] },
      { term: "sleep", instructions: ["Reply with genuine understanding of sleep's role in performance and health. Can reference sleep hygiene, circadian rhythm, or recovery. Takes it seriously. Never use em dashes. No bullet points."] },
      { term: "longevity", instructions: ["Reply with a science-forward perspective on healthy aging. Can reference VO2 max, muscle mass, metabolic health, or zone 2 training. Not selling supplements. Never use em dashes. No bullet points."] },
      { term: "strength training", instructions: ["Reply as someone who lifts regularly. Can reference compound movements, periodization, or the importance of muscle mass for longevity. Practical and direct. Never use em dashes. No bullet points."] },
      { term: "protein", instructions: ["Reply with understanding of protein's role in muscle synthesis and satiety. Can reference targets like g/lb bodyweight. Evidence-based, not bro science. Never use em dashes. No bullet points."] },
      { term: "recovery", instructions: ["Reply with understanding that recovery is where adaptation happens. Can reference sleep, nutrition, deload weeks, or HRV. Not dismissive of rest. Never use em dashes. No bullet points."] },
      { term: "fitness", instructions: ["Reply as someone who has made fitness a lifestyle, not a phase. Can speak to consistency, habits, and the mental benefits alongside physical. Never use em dashes. No bullet points."] },
    ],
  },
];

// GET /api/admin/templates
adminRouter.get("/templates", async (_req: Request, res: Response) => {
  try {
    const rows = await templates().find({}).sort({ _id: 1 }).toArray();
    if (rows.length === 0) {
      await templates().insertMany(DEFAULT_TEMPLATES as never[]);
      res.json({ templates: DEFAULT_TEMPLATES });
      return;
    }
    res.json({ templates: rows });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// POST /api/admin/templates — create
adminRouter.post("/templates", async (req: Request, res: Response) => {
  try {
    const { name, description, xAccounts, instagramAccounts, keywords } = req.body as { name: string; description?: string; xAccounts: { handle: string; instructions: string[] }[]; instagramAccounts: { handle: string; instructions: string[] }[]; keywords: { term: string; instructions: string[] }[] };
    if (!name) { res.status(400).json({ error: "name is required" }); return; }
    await templates().insertOne({ _id: name, description, xAccounts, instagramAccounts, keywords });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// PUT /api/admin/templates/:id — update
adminRouter.put("/templates/:id", async (req: Request, res: Response) => {
  try {
    const { description, xAccounts, instagramAccounts, keywords } = req.body as { description?: string; xAccounts: { handle: string; instructions: string[] }[]; instagramAccounts: { handle: string; instructions: string[] }[]; keywords: { term: string; instructions: string[] }[] };
    await templates().updateOne({ _id: req.params.id }, { $set: { description, xAccounts, instagramAccounts, keywords } });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// DELETE /api/admin/templates/:id
adminRouter.delete("/templates/:id", async (req: Request, res: Response) => {
  try {
    await templates().deleteOne({ _id: req.params.id });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// GET /api/admin/pricing
adminRouter.get("/pricing", async (_req: Request, res: Response) => {
  try {
    const rows = await modelPricing().find({}).sort({ provider: 1, _id: 1 }).toArray();
    // Seed defaults if collection is empty
    if (rows.length === 0) {
      await modelPricing().insertMany(DEFAULT_PRICING as never[]);
      res.json({ pricing: DEFAULT_PRICING });
      return;
    }
    res.json({ pricing: rows });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// PUT /api/admin/pricing  — full replace
adminRouter.put("/pricing", async (req: Request, res: Response) => {
  try {
    const { pricing } = req.body as {
      pricing: Array<{ model: string; provider: string; inputPer1M: number; outputPer1M: number; defaultTemperature?: number; defaultMaxOutputTokens?: number }>;
    };
    if (!Array.isArray(pricing)) { res.status(400).json({ error: "pricing must be an array" }); return; }

    await modelPricing().deleteMany({});
    if (pricing.length > 0) {
      await modelPricing().insertMany(
        pricing.map(r => ({
          _id: r.model, provider: r.provider,
          inputPer1M: r.inputPer1M, outputPer1M: r.outputPer1M,
          ...(r.defaultTemperature != null ? { defaultTemperature: r.defaultTemperature } : {}),
          ...(r.defaultMaxOutputTokens != null ? { defaultMaxOutputTokens: r.defaultMaxOutputTokens } : {}),
        })) as never[]
      );
    }
    invalidatePricingCache();
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// POST /api/admin/users/:id/bot/start
adminRouter.post("/users/:id/bot/start", async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    await startBotForUser(id); // token generated server-side if not stored
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// POST /api/admin/users/:id/bot/stop
adminRouter.post("/users/:id/bot/stop", async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    await stopBotForUser(id);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// ── Admin Personas (manage any user's personas) ───────────────────────────────

// GET /api/admin/users/:id/personas
adminRouter.get("/users/:id/personas", async (req: Request, res: Response) => {
  try {
    const userId = String(req.params.id);
    const list = await personas().find({ userId }).sort({ createdAt: 1 }).toArray();
    res.json(list);
  } catch (err) { res.status(500).json({ error: String(err) }); }
});

// POST /api/admin/users/:id/personas
adminRouter.post("/users/:id/personas", async (req: Request, res: Response) => {
  try {
    const userId = String(req.params.id);
    const { name, text } = req.body as { name?: string; text?: string };
    if (!name?.trim()) { res.status(400).json({ error: "name is required" }); return; }
    if (!text?.trim()) { res.status(400).json({ error: "text is required" }); return; }
    const _id = new ObjectId().toHexString();
    await personas().insertOne({ _id, userId, name: name.trim(), text: text.trim(), createdAt: new Date() });
    res.status(201).json({ _id });
  } catch (err) { res.status(500).json({ error: String(err) }); }
});

// PUT /api/admin/users/:id/personas/:personaId
adminRouter.put("/users/:id/personas/:personaId", async (req: Request, res: Response) => {
  try {
    const userId = String(req.params.id);
    const { name, text } = req.body as { name?: string; text?: string };
    if (!name?.trim()) { res.status(400).json({ error: "name is required" }); return; }
    if (!text?.trim()) { res.status(400).json({ error: "text is required" }); return; }
    const result = await personas().updateOne(
      { _id: req.params.personaId, userId },
      { $set: { name: name.trim(), text: text.trim() } },
    );
    if (result.matchedCount === 0) { res.status(404).json({ error: "not found" }); return; }
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ error: String(err) }); }
});

// DELETE /api/admin/users/:id/personas/:personaId
adminRouter.delete("/users/:id/personas/:personaId", async (req: Request, res: Response) => {
  try {
    const userId = String(req.params.id);
    const result = await personas().deleteOne({ _id: req.params.personaId, userId });
    if (result.deletedCount === 0) { res.status(404).json({ error: "not found" }); return; }
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ error: String(err) }); }
});

// ── Admin Campaigns (manage any user's campaigns) ─────────────────────────────

// GET /api/admin/users/:id/campaigns
adminRouter.get("/users/:id/campaigns", async (req: Request, res: Response) => {
  try {
    const userId = String(req.params.id);
    const list = await campaigns().find({ userId }).sort({ createdAt: -1 }).toArray();
    const personaIds = [...new Set(list.map(c => c.personaId).filter(Boolean))];
    const personaMap: Record<string, string> = {};
    if (personaIds.length) {
      const ps = await personas().find({ _id: { $in: personaIds } }).toArray();
      ps.forEach(p => { personaMap[p._id] = p.name; });
    }
    res.json(list.map(c => ({ ...c, personaName: personaMap[c.personaId] ?? c.personaId })));
  } catch (err) { res.status(500).json({ error: String(err) }); }
});

// POST /api/admin/users/:id/campaigns
adminRouter.post("/users/:id/campaigns", async (req: Request, res: Response) => {
  try {
    const userId = String(req.params.id);
    const body = req.body as { name?: string; personaId?: string; xAccounts?: string[]; instagramAccounts?: string[]; xKeywords?: string[]; instagramKeywords?: string[]; flow?: unknown[] };
    if (!body.name?.trim()) { res.status(400).json({ error: "name is required" }); return; }
    if (!body.personaId) { res.status(400).json({ error: "personaId is required" }); return; }
    const _id = new ObjectId().toHexString();
    const now = new Date();
    await campaigns().insertOne({
      _id, userId, name: body.name.trim(), status: "draft",
      personaId: body.personaId,
      xAccounts: body.xAccounts ?? [], instagramAccounts: body.instagramAccounts ?? [],
      xKeywords: body.xKeywords ?? [], instagramKeywords: body.instagramKeywords ?? [],
      flow: (body.flow ?? []) as import("../db.js").FlowStep[],
      createdAt: now, updatedAt: now,
    });
    res.status(201).json({ _id });
  } catch (err) { res.status(500).json({ error: String(err) }); }
});

// PUT /api/admin/users/:id/campaigns/:campaignId
adminRouter.put("/users/:id/campaigns/:campaignId", async (req: Request, res: Response) => {
  try {
    const userId = String(req.params.id);
    const body = req.body as Record<string, unknown>;
    if (body.status === "active") {
      await campaigns().updateMany({ userId, status: "active", _id: { $ne: String(req.params.campaignId) } }, { $set: { status: "paused", updatedAt: new Date() } });
    }
    const updateFields: Record<string, unknown> = { updatedAt: new Date() };
    for (const k of ["name", "status", "personaId", "xAccounts", "instagramAccounts", "xKeywords", "instagramKeywords", "flow"]) {
      if (body[k] !== undefined) updateFields[k] = body[k];
    }
    const result = await campaigns().updateOne({ _id: req.params.campaignId, userId }, { $set: updateFields });
    if (result.matchedCount === 0) { res.status(404).json({ error: "not found" }); return; }
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ error: String(err) }); }
});

// DELETE /api/admin/users/:id/campaigns/:campaignId
adminRouter.delete("/users/:id/campaigns/:campaignId", async (req: Request, res: Response) => {
  try {
    const userId = String(req.params.id);
    const result = await campaigns().deleteOne({ _id: req.params.campaignId, userId });
    if (result.deletedCount === 0) { res.status(404).json({ error: "not found" }); return; }
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ error: String(err) }); }
});

// ── Campaign Stats ─────────────────────────────────────────────────────────────

// GET /api/admin/users/:id/campaigns/:campaignId/stats
adminRouter.get("/users/:id/campaigns/:campaignId/stats", async (req: Request, res: Response) => {
  try {
    const userId = String(req.params.id);
    const campaignId = String(req.params.campaignId);

    const docs = await commentedPosts().find({ userId, campaignId }).sort({ commentedAt: -1 }).toArray();

    const total = docs.length;
    const bySource: Record<string, number> = {};
    const byAccount: Record<string, number> = {};
    const byKeyword: Record<string, number> = {};
    const byPlatform: Record<string, number> = {};
    const byDay: Record<string, number> = {};

    for (const d of docs) {
      const src = d.source ?? "unknown";
      bySource[src] = (bySource[src] ?? 0) + 1;

      if (d.accountHandle) byAccount[d.accountHandle] = (byAccount[d.accountHandle] ?? 0) + 1;
      if (d.searchTerm)    byKeyword[d.searchTerm]    = (byKeyword[d.searchTerm] ?? 0) + 1;

      const plat = d.platform ?? "unknown";
      byPlatform[plat] = (byPlatform[plat] ?? 0) + 1;

      const day = d.commentedAt.toISOString().slice(0, 10);
      byDay[day] = (byDay[day] ?? 0) + 1;
    }

    // Fetch all engagement checks (any status)
    const engDocs = await engagementChecks().find({ userId, campaignId }).toArray();
    const engPending = engDocs.filter(e => e.status === "pending").length;

    type EngResult = { commentFound: boolean; commentLikes: number; commentReplies: number };
    const engByPostId = new Map<string, Record<string, EngResult | null>>();
    for (const e of engDocs) {
      if (!engByPostId.has(e.postId)) engByPostId.set(e.postId, {});
      engByPostId.get(e.postId)![e.checkType] = e.result ?? null;
    }

    const comments = docs.map(d => {
      const nativePostId = d._id.split(":").slice(2).join(":");
      const eng = engByPostId.get(nativePostId) ?? {};
      return {
        postUrl: d.postUrl ?? null,
        commentText: d.commentText ?? null,
        commentedAt: d.commentedAt,
        source: d.source ?? null,
        accountHandle: d.accountHandle ?? null,
        searchTerm: d.searchTerm ?? null,
        platform: d.platform ?? null,
        mediaType: d.mediaType ?? "text",
        engagement: eng ?? {},
      };
    });

    type PlatTotals = { comments: number; commentLikes: number; commentReposts: number; commentReplies: number; commentViews: number };
    const byPlatformTotals: Record<string, PlatTotals> = {};
    let totalCommentLikes = 0;
    for (const c of comments) {
      const plat = c.platform ?? "unknown";
      if (!byPlatformTotals[plat]) byPlatformTotals[plat] = { comments: 0, commentLikes: 0, commentReposts: 0, commentReplies: 0, commentViews: 0 };
      byPlatformTotals[plat].comments++;
      const engValues = Object.values(c.engagement).filter((v): v is EngResult => v !== null && v.commentFound);
      const best = engValues.length ? engValues[engValues.length - 1] : null;
      if (best) {
        byPlatformTotals[plat].commentLikes   += best.commentLikes;
        byPlatformTotals[plat].commentReposts += (best as unknown as Record<string,number>).commentReposts ?? 0;
        byPlatformTotals[plat].commentReplies += (best as unknown as Record<string,number>).commentReplies ?? 0;
        byPlatformTotals[plat].commentViews  += (best as unknown as Record<string,number>).commentViews  ?? 0;
        totalCommentLikes += best.commentLikes;
      }
    }

    const engByType: Record<string, { count: number; commentFound: number; commentLikes: number; commentReplies: number; commentViews: number }> = {};
    for (const e of engDocs.filter(e => e.status === "done")) {
      const t = e.checkType;
      if (!engByType[t]) engByType[t] = { count: 0, commentFound: 0, commentLikes: 0, commentReplies: 0, commentViews: 0 };
      engByType[t].count++;
      if (e.result?.commentFound) engByType[t].commentFound++;
      engByType[t].commentLikes   += e.result?.commentLikes   ?? 0;
      engByType[t].commentReplies += (e.result as unknown as Record<string,number>)?.commentReplies ?? 0;
      engByType[t].commentViews   += (e.result as unknown as Record<string,number>)?.commentViews   ?? 0;
    }
    const engagement: Record<string, { checks: number; commentFoundPct: number; avgCommentLikes: number; avgCommentReplies: number; avgCommentViews: number }> = {};
    for (const [type, d] of Object.entries(engByType)) {
      engagement[type] = {
        checks: d.count,
        commentFoundPct: d.count ? Math.round((d.commentFound / d.count) * 100) : 0,
        avgCommentLikes:   d.count ? Math.round((d.commentLikes   / d.count) * 10) / 10 : 0,
        avgCommentReplies: d.count ? Math.round((d.commentReplies / d.count) * 10) / 10 : 0,
        avgCommentViews:   d.count ? Math.round((d.commentViews   / d.count) * 10) / 10 : 0,
      };
    }

    // Real API cost from balance transactions — split by type
    const allTxns = await balanceTransactions()
      .find({ userId, campaignId, type: "debit" })
      .toArray();
    const commentRealCostUsd = parseFloat(
      allTxns.filter(t => !t.description.startsWith("Campaign analysis") && !t.description.startsWith("Campaign generation"))
        .reduce((s, t) => s + (t.realCostUsd ?? 0), 0).toFixed(8)
    );
    const analysisRealCostUsd = parseFloat(
      allTxns.filter(t => t.description.startsWith("Campaign analysis") || t.description.startsWith("Campaign generation"))
        .reduce((s, t) => s + (t.realCostUsd ?? 0), 0).toFixed(8)
    );

    res.json({ total, bySource, byAccount, byKeyword, byPlatform, byDay, comments, totalCommentLikes, byPlatformTotals, engagement, engagementPending: engPending, realCostUsd: commentRealCostUsd, analysisRealCostUsd });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// GET /api/admin/users/:id/campaign-ai-logs — AI analysis & generation logs
adminRouter.get("/users/:id/campaign-ai-logs", async (req: Request, res: Response) => {
  try {
    const userId = req.params.id;
    const limit = Math.min(Number(req.query.limit ?? 50), 200);
    const docs = await activityLogs()
      .find({ userId, context: "campaign-ai" })
      .sort({ ts: -1 })
      .limit(limit)
      .toArray();
    res.json(docs);
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});
