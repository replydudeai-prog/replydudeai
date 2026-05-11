import { Router, type Request, type Response } from "express";
import { ObjectId } from "mongodb";
import { requireAuth, type AuthRequest } from "../middleware/requireAuth.js";
import { engagementChecks, users, commentedPosts } from "../db.js";

export const engagementRouter = Router();
engagementRouter.use(requireAuth as (req: Request, res: Response, next: () => void) => void);

// GET /api/engagement/due?platform=x
// Returns pending checks whose scheduledFor has passed (up to 20 per call).
engagementRouter.get("/due", async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthRequest).userId;
    const platform = req.query.platform as string | undefined;
    const query: Record<string, unknown> = { userId, status: "pending", scheduledFor: { $lte: new Date() } };
    if (platform) query.platform = platform;
    const postId = req.query.postId as string | undefined;
    if (postId) query.postId = postId;
    const docs = await engagementChecks()
      .find(query)
      .sort({ scheduledFor: 1 })
      .limit(postId ? 100 : 20)
      .toArray();
    res.json({ checks: docs });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// POST /api/engagement/:id/result  { commentFound, commentLikes, commentReposts, commentReplies }
engagementRouter.post("/:id/result", async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthRequest).userId;
    const { id } = req.params as { id: string };
    const { commentFound, commentLikes, commentReposts, commentReplies, commentViews, failed } = req.body as {
      commentFound?: boolean;
      commentLikes?: number;
      commentReposts?: number;
      commentReplies?: number;
      commentViews?: number;
      failed?: boolean;
    };
    await engagementChecks().updateOne(
      { _id: id, userId },
      { $set: {
        status: failed ? "failed" : "done",
        checkedAt: new Date(),
        ...(failed ? {} : { result: {
          commentFound: Boolean(commentFound),
          commentLikes: commentLikes ?? 0,
          commentReposts: commentReposts ?? 0,
          commentReplies: commentReplies ?? 0,
          commentViews: commentViews ?? 0,
        } }),
      } }
    );
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// POST /api/engagement/refetch  { postId }
// Deletes existing checks for a post and reschedules them due immediately.
engagementRouter.post("/refetch", async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthRequest).userId;
    const user = await users().findOne({ _id: userId });
    if (!user?.debugEnabled) { res.status(403).json({ error: "debug mode required" }); return; }

    const { postId } = req.body as { postId: string };
    if (!postId) { res.status(400).json({ error: "postId required" }); return; }

    // postId is the full _id from commentedPosts: "{userId}:{platform}:{nativePostId}"
    const doc = await commentedPosts().findOne({ _id: postId, userId });
    if (!doc) { res.status(404).json({ error: "comment not found" }); return; }

    const nativePostId = postId.split(":").slice(2).join(":");
    const extra = doc as unknown as Record<string, unknown>;

    // Delete existing checks for this post
    await engagementChecks().deleteMany({ userId, postId: nativePostId });

    // Reschedule with user's intervals, due in 10 seconds
    const intervals = user.engagementIntervals ?? [60, 1440, 10080];
    const fmt = (mins: number) => mins < 60 ? `${mins}m` : mins < 1440 ? `${Math.round(mins / 60)}h` : `${Math.round(mins / 1440)}d`;
    const now = Date.now();
    for (const mins of intervals) {
      await engagementChecks().insertOne({
        _id: new ObjectId().toHexString(),
        userId,
        ...(doc.campaignId ? { campaignId: doc.campaignId as string } : {}),
        platform: doc.platform ?? "x",
        postId: nativePostId,
        postUrl: doc.postUrl ?? "",
        ...(extra.commentUrl ? { commentUrl: String(extra.commentUrl) } : {}),
        commentText: doc.commentText ?? "",
        checkType: fmt(mins),
        scheduledFor: new Date(now - 60_000), // in the past so it's immediately due
        status: "pending" as const,
      });
    }

    res.json({ ok: true, scheduled: intervals.length });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// GET /api/engagement/stats?campaignId=xxx
// Returns aggregated engagement stats for a campaign (or all-time if no campaignId).
engagementRouter.get("/stats", async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthRequest).userId;
    const campaignId = req.query.campaignId as string | undefined;

    const match: Record<string, unknown> = { userId, status: "done" };
    if (campaignId) match.campaignId = campaignId;

    const docs = await engagementChecks().find(match).toArray();

    // Aggregate by checkType
    const byType: Record<string, { count: number; commentFound: number; commentLikes: number; commentReplies: number; commentViews: number }> = {};
    for (const d of docs) {
      const t = d.checkType;
      if (!byType[t]) byType[t] = { count: 0, commentFound: 0, commentLikes: 0, commentReplies: 0, commentViews: 0 };
      byType[t].count++;
      if (d.result?.commentFound) byType[t].commentFound++;
      byType[t].commentLikes   += d.result?.commentLikes   ?? 0;
      byType[t].commentReplies += d.result?.commentReplies ?? 0;
      byType[t].commentViews   += (d.result as unknown as Record<string,number>)?.commentViews ?? 0;
    }

    const summary: Record<string, { checks: number; commentFoundPct: number; avgCommentLikes: number; avgCommentReplies: number; avgCommentViews: number }> = {};
    for (const [type, d] of Object.entries(byType)) {
      summary[type] = {
        checks: d.count,
        commentFoundPct: d.count ? Math.round((d.commentFound / d.count) * 100) : 0,
        avgCommentLikes:   d.count ? Math.round((d.commentLikes   / d.count) * 10) / 10 : 0,
        avgCommentReplies: d.count ? Math.round((d.commentReplies / d.count) * 10) / 10 : 0,
        avgCommentViews:   d.count ? Math.round((d.commentViews   / d.count) * 10) / 10 : 0,
      };
    }

    const pending = await engagementChecks().countDocuments({ userId, status: "pending", ...(campaignId ? { campaignId } : {}) });

    res.json({ summary, pending });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});
