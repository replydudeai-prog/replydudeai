import { Router, type Request, type Response } from "express";
import { requireAuth, type AuthRequest } from "../middleware/requireAuth.js";
import { users, activityLogs, balanceTransactions, trendingSnapshots } from "../db.js";
import { generateComment } from "../lib/ai.js";
import { ObjectId } from "mongodb";
import { broadcast } from "../ws.js";

export const aiRouter = Router();
aiRouter.use(requireAuth as (req: Request, res: Response, next: () => void) => void);

// POST /api/ai/generate
// Body: { accountHandle, accountInstructions, postText, postUrl }
// Model/provider/temperature/tokens come from the user's account config set by admin.
// Returns: { comment: string }
aiRouter.post("/generate", async (req: Request, res: Response) => {
  const pessimisticReserve = 0.05; // $0.05 max realistic single-gen cost * markup
  let balanceReserved = false;
  const userId = (req as AuthRequest).userId;
  try {
    const { accountHandle, accountInstructions, postText, postUrl, platform, mediaData, persona: personaOverride, campaignId } = req.body as {
      accountHandle: string;
      accountInstructions?: string[];
      postText: string;
      postUrl: string;
      platform?: "instagram" | "x";
      mediaData?: { base64: string; contentType: string };
      persona?: string;
      campaignId?: string;
    };

    const userDoc = await users().findOne({ _id: userId });

    const provider = userDoc?.aiProvider ?? process.env.DEFAULT_AI_PROVIDER as "xai" ?? "xai";
    const apiKey = userDoc?.aiApiKey ?? process.env.DEFAULT_XAI_API_KEY ?? "";
    if (!apiKey) {
      res.status(422).json({ error: `No AI API key configured for this account` });
      return;
    }

    // Balance check — must have positive balance to use AI
    if (userDoc?.balance === undefined || userDoc.balance <= 0) {
      res.status(402).json({ error: "Insufficient balance" });
      return;
    }
    // Reserve balance atomically — prevents concurrent requests from overspending.
    // We reserve a pessimistic estimate upfront, then adjust after generation.
    const reserveResult = await users().findOneAndUpdate(
      { _id: userId, balance: { $gt: pessimisticReserve } },
      { $inc: { balance: -pessimisticReserve } },
      { returnDocument: "after" },
    );
    if (!reserveResult) {
      res.status(402).json({ error: "Insufficient balance" });
      return;
    }
    balanceReserved = true;

    const writeAiLog = async (message: string, level: "info" | "warn" | "error" = "info", payload?: unknown) => {
      const doc = {
        _id: new ObjectId().toHexString(),
        userId,
        ts: new Date(),
        level,
        platform: (platform ?? "system") as string,
        context: "ai",
        message: `[ai] ${message}`,
        ...(campaignId ? { campaignId } : {}),
        ...(payload !== undefined ? { payload: { ...(payload as Record<string, unknown>), ...(campaignId ? { campaignId } : {}) } } : {}),
      };
      await activityLogs().insertOne(doc).catch(() => {});
      broadcast("activity-log", userId, doc);
    };

    // Pass stored cookies so the backend can fetch media via gallery-dl in server mode
    const serverCookies = platform === "instagram"
      ? (userDoc as Record<string, unknown>)?.serverCookiesInstagram as Record<string, unknown>[] | undefined
      : (userDoc as Record<string, unknown>)?.serverCookiesX as Record<string, unknown>[] | undefined;

    // Fetch latest trending data (if any)
    let trendingTopics: Array<{ term: string; position: number }> | undefined;
    try {
      const snap = await trendingSnapshots().findOne({ userId }, { sort: { scrapedAt: -1 } });
      if (snap?.trends?.length) {
        // Only use if scraped within last 24 hours
        const ageMs = Date.now() - new Date(snap.scrapedAt).getTime();
        if (ageMs < 24 * 60 * 60 * 1000) trendingTopics = snap.trends;
      }
    } catch { /* non-critical */ }

    const { comment, costUsd, mediaCostUsd } = await generateComment({
      provider,
      apiKey,
      geminiApiKey: userDoc?.geminiApiKey ?? process.env.DEFAULT_GEMINI_API_KEY ?? "",
      model: userDoc?.aiModel ?? process.env.DEFAULT_AI_MODEL ?? (provider === "xai" ? "grok-4-1-fast-reasoning" : provider === "anthropic" ? "claude-sonnet-4-6" : "gpt-4o-mini"),
      temperature: userDoc?.aiTemperature ?? 0.8,
      maxOutputTokens: userDoc?.aiMaxOutputTokens ?? 120,
      accountHandle,
      accountInstructions,
      persona: personaOverride ?? userDoc?.persona,
      postText,
      postUrl,
      platform,
      mediaData,
      serverCookies: mediaData ? undefined : serverCookies,
      trendingTopics,
      logFn: (msg, lvl, payload) => { void writeAiLog(msg, lvl, payload); },
    });

    // Settle actual cost: refund the pessimistic reserve and debit real amount.
    if (costUsd > 0) {
      const markup = userDoc?.creditMarkup ?? 20;
      const genCost = costUsd - mediaCostUsd;
      const txns: Array<{ amount: number; realCostUsd: number; description: string }> = [];

      if (mediaCostUsd > 0) {
        txns.push({
          amount: -parseFloat((mediaCostUsd * markup).toFixed(8)),
          realCostUsd: parseFloat(mediaCostUsd.toFixed(8)),
          description: "Media analysis (gemini-2.5-flash)",
        });
      }
      if (genCost > 0) {
        txns.push({
          amount: -parseFloat((genCost * markup).toFixed(8)),
          realCostUsd: parseFloat(genCost.toFixed(8)),
          description: `Comment generation (${userDoc?.aiModel ?? provider})`,
        });
      }

      const totalDebit = txns.reduce((s, t) => s + Math.abs(t.amount), 0);
      // Refund reserve, apply actual cost in one atomic op
      const adjustment = pessimisticReserve - totalDebit;
      await users().updateOne({ _id: userId }, { $inc: { balance: adjustment } });

      const now = new Date();
      for (const t of txns) {
        await balanceTransactions().insertOne({
          _id: new ObjectId().toHexString(),
          userId,
          type: "debit",
          amount: t.amount,
          realCostUsd: t.realCostUsd,
          description: t.description,
          ...(campaignId ? { campaignId } : {}),
          ts: now,
        });
      }

      balanceReserved = false; // settled — don't refund in catch
      const updated = await users().findOne({ _id: userId }, { projection: { balance: 1 } });
      broadcast("balance-updated", userId, { balance: updated?.balance ?? 0 });
    } else {
      // No cost — refund the full reserve
      await users().updateOne({ _id: userId }, { $inc: { balance: pessimisticReserve } });
      balanceReserved = false;
    }

    res.json({ comment });
  } catch (err) {
    // Refund reserve if we reserved balance but failed before settling
    if (balanceReserved) {
      await users().updateOne(
        { _id: userId },
        { $inc: { balance: pessimisticReserve } },
      ).catch(() => {});
    }
    res.status(500).json({ error: String(err) });
  }
});
