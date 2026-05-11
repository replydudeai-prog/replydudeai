import { Router, type Request, type Response } from "express";
import { requireAuth, type AuthRequest } from "../middleware/requireAuth.js";
import { accountStates, commentedPosts, repliedTo, errorLogs, activityLogs, users, engagementChecks, balanceTransactions, campaigns, followerSnapshots, trendingSnapshots, walletChallenges } from "../db.js";
import bcrypt from "bcryptjs";
import { ObjectId } from "mongodb";
import { broadcast } from "../ws.js";

export const stateRouter = Router();
stateRouter.use(requireAuth as (req: Request, res: Response, next: () => void) => void);

// GET /api/state/recent-comment-count?platform=x&windowMs=7200000
stateRouter.get("/recent-comment-count", async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthRequest).userId;
    const platform = req.query.platform as string | undefined;
    const windowMs = Number(req.query.windowMs) || 7200000; // default 2h
    const since = new Date(Date.now() - windowMs);
    const filter: Record<string, unknown> = { userId, commentedAt: { $gte: since } };
    if (platform) filter.platform = platform;
    const count = await commentedPosts().countDocuments(filter);
    res.json({ count, platform: platform ?? "all", windowMs });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// GET /api/state/timing
stateRouter.get("/timing", async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthRequest).userId;
    const user = await users().findOne({ _id: userId });
    res.json({ min: user?.commentIntervalMin ?? 45, max: user?.commentIntervalMax ?? 90, headless: user?.headlessMode ?? false });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// GET /api/state/can-comment?handle=x:someHandle
stateRouter.get("/can-comment", async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthRequest).userId;
    const handle = String(req.query.handle ?? "");

    const user = await users().findOne({ _id: userId });
    const maxPerDay = user?.maxCommentsPerAccountPerDay ?? 10;

    const doc = await accountStates().findOne({ _id: `${userId}:${handle}` });
    if (!doc) { res.json({ canComment: true }); return; }

    const today = new Date().toISOString().slice(0, 10);
    if (doc.commentsToday?.date !== today) { res.json({ canComment: true }); return; }

    res.json({ canComment: (doc.commentsToday?.count ?? 0) < maxPerDay });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// POST /api/state/record-comment  { handle, postId }
stateRouter.post("/record-comment", async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthRequest).userId;
    const { handle, postId } = req.body as { handle: string; postId: string };
    const today = new Date().toISOString().slice(0, 10);
    const id = `${userId}:${handle}`;

    const doc = await accountStates().findOne({ _id: id });
    if (doc && doc.commentsToday.date !== today) {
      // Day rolled over — reset count to 1
      await accountStates().updateOne({ _id: id }, {
        $set: { lastCommentedPostId: postId, "commentsToday.date": today, "commentsToday.count": 1 },
      });
    } else {
      await accountStates().updateOne({ _id: id }, {
        $set: { userId, lastCommentedPostId: postId, "commentsToday.date": today },
        $inc: { "commentsToday.count": 1 },
      }, { upsert: true });
    }

    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// GET /api/state/has-commented?postId=x:12345
stateRouter.get("/has-commented", async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthRequest).userId;
    const postId = String(req.query.postId ?? "");
    const doc = await commentedPosts().findOne({ _id: `${userId}:${postId}` });
    res.json({ hasCommented: doc !== null });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// POST /api/state/record-commented  { postId, postUrl?, commentText?, source?, accountHandle?, searchTerm?, platform?, mediaType? }
stateRouter.post("/record-commented", async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthRequest).userId;
    const { postId, postUrl, commentText, source, accountHandle, searchTerm, platform, mediaType, campaignId, commentUrl, postAuthor } = req.body as {
      postId: string; postUrl?: string; commentText?: string;
      source?: "account" | "search" | "mention"; accountHandle?: string; searchTerm?: string;
      platform?: string; mediaType?: "text" | "image" | "video"; campaignId?: string; commentUrl?: string;
      postAuthor?: string;
    };
    const extra: Record<string, unknown> = {};
    if (postUrl)       extra.postUrl = postUrl;
    if (commentText)   extra.commentText = commentText;
    if (source)        extra.source = source;
    if (accountHandle) extra.accountHandle = accountHandle;
    if (searchTerm)    extra.searchTerm = searchTerm;
    if (postAuthor)    extra.postAuthor = postAuthor;
    if (platform)      extra.platform = platform;
    if (mediaType)     extra.mediaType = mediaType;
    if (campaignId)    extra.campaignId = campaignId;
    if (commentUrl)    extra.commentUrl = commentUrl;
    // Tag comment with current campaign edit version
    if (campaignId) {
      try {
        const camp = await campaigns().findOne({ _id: campaignId }, { projection: { currentEditId: 1 } });
        if (camp?.currentEditId) extra.editId = camp.currentEditId;
      } catch { /* non-critical */ }
    }
    const inserted = await commentedPosts().updateOne(
      { _id: `${userId}:${postId}` },
      { $setOnInsert: { userId, commentedAt: new Date(), ...extra } },
      { upsert: true }
    );

    // Schedule engagement checks using user's custom intervals (or defaults 60/1440/10080 min)
    if (inserted.upsertedCount && postUrl && commentText && platform) {
      const nativePostId = postId.replace(/^[^:]+:/, ""); // strip "platform:" prefix
      const now = Date.now();
      const user = await users().findOne({ _id: userId });
      const [m1, m2, m3] = user?.engagementIntervals ?? [60, 1440, 10080];
      const fmt = (mins: number) => mins < 60 ? `${mins}m` : mins < 1440 ? `${Math.round(mins / 60)}h` : `${Math.round(mins / 1440)}d`;
      const checks = [
        { type: fmt(m1), offsetMs: m1 * 60 * 1000 },
        { type: fmt(m2), offsetMs: m2 * 60 * 1000 },
        { type: fmt(m3), offsetMs: m3 * 60 * 1000 },
      ];
      await Promise.all(checks.map(c =>
        engagementChecks().insertOne({
          _id: new ObjectId().toHexString(),
          userId,
          ...(campaignId ? { campaignId } : {}),
          platform,
          postId: nativePostId,
          postUrl,
          ...(commentUrl ? { commentUrl } : {}),
          commentText,
          checkType: c.type,
          scheduledFor: new Date(now + c.offsetMs),
          status: "pending",
        })
      ));
    }

    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// GET /api/state/missing-post-authors — comments without postAuthor that have a postUrl
stateRouter.get("/missing-post-authors", async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthRequest).userId;
    const platform = (req.query.platform as string) || "instagram";
    const docs = await commentedPosts().find({
      userId,
      platform,
      postUrl: { $exists: true, $ne: null as unknown as string },
      postAuthor: { $exists: false },
    }).project({ _id: 1, postUrl: 1 }).limit(500).toArray();
    res.json(docs);
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// PATCH /api/state/post-author — update postAuthor for a comment
stateRouter.patch("/post-author", async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthRequest).userId;
    const { commentId, postAuthor } = req.body as { commentId: string; postAuthor: string };
    if (!commentId || !postAuthor) { res.status(400).json({ error: "commentId and postAuthor required" }); return; }
    await commentedPosts().updateOne({ _id: commentId, userId }, { $set: { postAuthor } });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// GET /api/state/verified-follow-bell — handles already verified
stateRouter.get("/verified-follow-bell", async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthRequest).userId;
    const user = await users().findOne({ _id: userId }, { projection: { verifiedFollowBell: 1 } });
    res.json(user?.verifiedFollowBell ?? []);
  } catch (err) { res.status(500).json({ error: String(err) }); }
});

// POST /api/state/verified-follow-bell — save verified handles
stateRouter.post("/verified-follow-bell", async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthRequest).userId;
    const { handles } = req.body as { handles: string[] };
    if (!handles?.length) { res.json({ ok: true }); return; }
    await users().updateOne({ _id: userId }, { $addToSet: { verifiedFollowBell: { $each: handles } } });
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ error: String(err) }); }
});

// POST /api/state/trending-snapshot — save scraped trending data
stateRouter.post("/trending-snapshot", async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthRequest).userId;
    const { trends } = req.body as { trends: Array<{ term: string; position: number }> };
    if (!trends?.length) { res.status(400).json({ error: "trends required" }); return; }
    await trendingSnapshots().insertOne({
      _id: new ObjectId().toHexString(),
      userId,
      trends,
      scrapedAt: new Date(),
    });
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ error: String(err) }); }
});

// GET /api/state/trending-latest — get most recent trending snapshot
stateRouter.get("/trending-latest", async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthRequest).userId;
    const snap = await trendingSnapshots().findOne({ userId }, { sort: { scrapedAt: -1 } });
    res.json(snap ?? null);
  } catch (err) { res.status(500).json({ error: String(err) }); }
});

// POST /api/state/follower-snapshot — save a follower count snapshot
stateRouter.post("/follower-snapshot", async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthRequest).userId;
    const { campaignId, platform, count } = req.body as { campaignId: string; platform: "x" | "instagram"; count: number };
    if (!campaignId || !platform || count == null) { res.status(400).json({ error: "campaignId, platform, count required" }); return; }
    await followerSnapshots().insertOne({
      _id: new ObjectId().toHexString(),
      userId, campaignId, platform,
      count: Math.round(count),
      ts: new Date(),
    });
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ error: String(err) }); }
});

// GET /api/state/activity?limit=50&before=...&sort=newest&platform=all
stateRouter.get("/activity", async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthRequest).userId;
    const limit = Math.min(Number(req.query.limit ?? 50), 200);
    const before = req.query.before as string | undefined;
    const sort = (req.query.sort as string) ?? "newest";
    const platformFilter = (req.query.platform as string) ?? "all";

    const query: Record<string, unknown> = { userId, postUrl: { $exists: true }, commentText: { $exists: true } };
    if (before && (sort === "newest" || sort === "oldest")) {
      query.commentedAt = sort === "newest" ? { $lt: new Date(before) } : { $gt: new Date(before) };
    }
    if (platformFilter && platformFilter !== "all") {
      // platform is encoded in _id as "{userId}:{platform}:{postId}"
      query._id = { $regex: `^${userId}:${platformFilter}:` };
    }

    const isEngSort = sort === "engagement" || sort === "likes" || sort === "views";
    const dbSort: Record<string, 1 | -1> = sort === "oldest" ? { commentedAt: 1 } : { commentedAt: -1 };
    const page = Math.max(1, Number(req.query.page ?? 1));

    // For time-based sorts: use cursor pagination. For engagement sorts: fetch all, sort, paginate.
    let docs;
    let hasMore: boolean;
    if (isEngSort) {
      docs = await commentedPosts().find(query).sort(dbSort).toArray();
      hasMore = false; // pagination handled after sort
    } else {
      docs = await commentedPosts().find(query).sort(dbSort).limit(limit + 1).toArray();
      hasMore = docs.length > limit;
      if (hasMore) docs.pop();
    }

    // Join engagement checks
    const postIds = docs.map(d => d._id.split(":").slice(2).join(":"));
    const engDocs = postIds.length
      ? await engagementChecks().find({ userId, postId: { $in: postIds } }).toArray()
      : [];
    const engByPostId = new Map<string, Record<string, unknown>>();
    for (const e of engDocs) {
      if (!engByPostId.has(e.postId)) engByPostId.set(e.postId, {});
      engByPostId.get(e.postId)![e.checkType] = e.result ?? null;
    }

    let activity = docs.map((d) => {
      const nativePostId = d._id.split(":").slice(2).join(":");
      const platform = d._id.split(":")[1] ?? null;
      return {
        postId: d._id,
        postUrl: d.postUrl,
        commentText: d.commentText,
        commentedAt: d.commentedAt,
        source: d.source ?? null,
        accountHandle: d.accountHandle ?? null,
        searchTerm: d.searchTerm ?? null,
        postAuthor: (d as Record<string, unknown>).postAuthor ?? null,
        platform,
        engagement: engByPostId.get(nativePostId) ?? {},
      };
    });

    // Sort by engagement metrics (can't do in DB — need joined data)
    if (sort === "engagement" || sort === "likes" || sort === "views") {
      type EngVal = { commentFound?: boolean; commentLikes?: number; commentViews?: number };
      const getBest = (eng: Record<string, unknown>) => {
        const vals = Object.values(eng).filter((v): v is EngVal => v !== null && typeof v === "object" && (v as EngVal).commentFound === true);
        return vals.length ? vals[vals.length - 1] : null;
      };
      activity.sort((a, b) => {
        const ba = getBest(a.engagement), bb = getBest(b.engagement);
        if (sort === "likes") return ((bb?.commentLikes ?? 0) - (ba?.commentLikes ?? 0));
        if (sort === "views") return ((bb?.commentViews ?? 0) - (ba?.commentViews ?? 0));
        // engagement: views for X, likes for IG
        const va = ba ? (a.platform === "x" ? (ba.commentViews ?? 0) : (ba.commentLikes ?? 0)) : 0;
        const vb = bb ? (b.platform === "x" ? (bb.commentViews ?? 0) : (bb.commentLikes ?? 0)) : 0;
        return vb - va;
      });
    }

    if (isEngSort) {
      // Page-based pagination for engagement sorts
      const total = activity.length;
      const pages = Math.ceil(total / limit);
      activity = activity.slice((page - 1) * limit, page * limit);
      res.json({ activity, hasMore: page < pages, nextCursor: null, total, page, pages });
    } else {
      const nextCursor = hasMore && docs.length ? docs[docs.length - 1].commentedAt.toISOString() : null;
      res.json({ activity, hasMore, nextCursor });
    }
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// GET /api/state/find-comment-source?platform=x&commentText=...
// Returns the postUrl of the post the bot commented on, matched by the stored comment text.
stateRouter.get("/find-comment-source", async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthRequest).userId;
    const platform = String(req.query.platform ?? "");
    const commentText = String(req.query.commentText ?? "").trim();
    if (!platform || !commentText) { res.json({ postUrl: null }); return; }
    const doc = await commentedPosts().findOne({
      userId,
      commentText,
      _id: { $regex: `^${userId}:${platform}:` },
    });
    res.json({
      postUrl: doc?.postUrl ?? null,
      source: doc?.source ?? null,
      accountHandle: doc?.accountHandle ?? null,
      searchTerm: doc?.searchTerm ?? null,
    });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// GET /api/state/watch-list?platform=x&sinceHours=24
stateRouter.get("/watch-list", async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthRequest).userId;
    const platform = req.query.platform as string;
    const sinceHours = Number(req.query.sinceHours ?? 24);
    const since = new Date(Date.now() - sinceHours * 60 * 60 * 1000);
    const prefix = `${userId}:${platform}:`;
    const docs = await commentedPosts().find({
      userId,
      commentedAt: { $gte: since },
      _id: { $regex: `^${prefix}` },
      postUrl: { $exists: true },
    }).toArray();
    res.json({ posts: docs.map(d => ({ postId: d._id.slice(prefix.length), postUrl: d.postUrl! })) });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// GET /api/state/has-replied?platform=x&replyId=xxx
stateRouter.get("/has-replied", async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthRequest).userId;
    const { platform, replyId } = req.query as { platform: string; replyId: string };
    const doc = await repliedTo().findOne({ _id: `${userId}:${platform}:${replyId}` });
    res.json({ hasReplied: Boolean(doc) });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// POST /api/state/errors  { platform, context, message, url?, stack? }
stateRouter.post("/errors", async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthRequest).userId;
    const { platform, context, message, url, stack, screenshotBase64 } = req.body as {
      platform: string; context: string; message: string; url?: string; stack?: string; screenshotBase64?: string;
    };
    const doc: Record<string, unknown> = {
      _id: new ObjectId().toHexString(),
      userId, platform, context, message,
      occurredAt: new Date(),
    };
    if (url) doc.url = url;
    if (stack) doc.stack = stack;
    if (screenshotBase64) doc.screenshotBase64 = screenshotBase64;
    await errorLogs().insertOne(doc as unknown as import("../db.js").ErrorLogDoc);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// POST /api/state/logs  { platform, context, level, message }
stateRouter.post("/logs", async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthRequest).userId;
    const { platform, context, level, message, payload } = req.body as {
      platform: string; context: string; level: string; message: string; payload?: unknown;
    };
    const doc = {
      _id: new ObjectId().toHexString(),
      userId,
      ts: new Date(),
      level: (["info", "warn", "error"].includes(level) ? level : "info") as "info" | "warn" | "error",
      platform: platform ?? "system",
      context: context ?? "session",
      message: String(message ?? ""),
      ...(payload !== undefined ? { payload } : {}),
    };
    await activityLogs().insertOne(doc);
    broadcast("activity-log", userId, doc);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// GET /api/state/errors?limit=50
stateRouter.get("/errors", async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthRequest).userId;
    const limit = Math.min(Number(req.query.limit ?? 50), 200);
    const docs = await errorLogs().find({ userId }).sort({ occurredAt: -1 }).limit(limit).toArray();
    res.json({ errors: docs });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// GET /api/state/app-config
stateRouter.get("/app-config", async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthRequest).userId;
    const user = await users().findOne({ _id: userId });
    res.json({
      platforms: user?.platforms ?? { x: true, instagram: false },
      xHandle: user?.xHandle ?? "",
      instagramHandle: user?.instagramHandle ?? "",
      xSearchEnabled: user?.xSearchEnabled ?? false,
      instagramSearchEnabled: user?.instagramSearchEnabled ?? false,
      headlessMode: user?.headlessMode ?? false,
      xAccounts: user?.xAccounts ?? [],
      instagramAccounts: user?.instagramAccounts ?? [],
      xKeywords: user?.xKeywords ?? [],
      instagramKeywords: user?.instagramKeywords ?? [],
      flowSettings: {
        mentionsCount: 5,
        scrollAfterMentionsSec: { min: 60, max: 120 },
        scrollAfterAccountSec: { min: 180, max: 300 },
        scrollAfterKeywordSec: { min: 60, max: 120 },
        scrollWaitPerPostMs: { min: 2000, max: 5000 },
        ...(user?.flowSettings ?? {}),
      },
      engagementIntervals: user?.engagementIntervals ?? [60, 1440, 10080],
      trendingRefreshHours: user?.trendingRefreshHours ?? 6,
      showLiveLogsInClient: user?.showLiveLogsInClient ?? false,
      debugEnabled: user?.debugEnabled ?? false,
      persona: user?.persona ?? "",
      runOnServer: user?.runOnServer ?? false,
      serverBotStatus: user?.serverBotStatus ?? "idle",
      serverBotPlatform: user?.serverBotPlatform ?? null,
      serverBotStartedAt: user?.serverBotStartedAt ?? null,
    });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// PUT /api/state/app-config
stateRouter.put("/app-config", async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthRequest).userId;
    const {
      platforms, xHandle, instagramHandle,
      xSearchEnabled, instagramSearchEnabled,
      headlessMode,
      xAccounts, instagramAccounts, xKeywords, instagramKeywords,
      flowSettings, persona, engagementIntervals,
    } = req.body as {
      platforms?: { x: boolean; instagram: boolean };
      xHandle?: string; instagramHandle?: string;
      xSearchEnabled?: boolean; instagramSearchEnabled?: boolean;
      headlessMode?: boolean;
      xAccounts?: unknown[]; instagramAccounts?: unknown[];
      xKeywords?: unknown[]; instagramKeywords?: unknown[];
      flowSettings?: unknown;
      persona?: string;
      engagementIntervals?: [number, number, number];
      trendingRefreshHours?: number;
    };
    const $set: Record<string, unknown> = {};
    if (platforms !== undefined) $set.platforms = platforms;
    if (xHandle !== undefined) $set.xHandle = xHandle;
    if (instagramHandle !== undefined) $set.instagramHandle = instagramHandle;
    if (xSearchEnabled !== undefined) $set.xSearchEnabled = xSearchEnabled;
    if (instagramSearchEnabled !== undefined) $set.instagramSearchEnabled = instagramSearchEnabled;
    if (headlessMode !== undefined) $set.headlessMode = headlessMode;
    if (xAccounts !== undefined) $set.xAccounts = xAccounts;
    if (instagramAccounts !== undefined) $set.instagramAccounts = instagramAccounts;
    if (xKeywords !== undefined) $set.xKeywords = xKeywords;
    if (instagramKeywords !== undefined) $set.instagramKeywords = instagramKeywords;
    if (flowSettings !== undefined) $set.flowSettings = flowSettings;
    if (persona !== undefined) $set.persona = persona;
    if (engagementIntervals !== undefined) $set.engagementIntervals = engagementIntervals;
    const { trendingRefreshHours } = req.body as { trendingRefreshHours?: number };
    if (trendingRefreshHours !== undefined) $set.trendingRefreshHours = trendingRefreshHours;
    if (Object.keys($set).length) {
      await users().updateOne({ _id: userId }, { $set });
      broadcast("config-updated", userId);
    }
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// POST /api/state/record-replied  { platform, replyId }
stateRouter.post("/record-replied", async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthRequest).userId;
    const { platform, replyId } = req.body as { platform: string; replyId: string };
    await repliedTo().updateOne(
      { _id: `${userId}:${platform}:${replyId}` },
      { $setOnInsert: { userId, repliedAt: new Date() } },
      { upsert: true }
    );
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// GET /api/state/cycles
stateRouter.get("/cycles", async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthRequest).userId;
    const user = await users().findOne({ _id: userId });
    res.json({
      xAccountCycle: user?.xAccountCycle ?? [],
      instagramAccountCycle: user?.instagramAccountCycle ?? [],
      xKeywordCycle: user?.xKeywordCycle ?? [],
      instagramKeywordCycle: user?.instagramKeywordCycle ?? [],
    });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// PUT /api/state/cycles
stateRouter.put("/cycles", async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthRequest).userId;
    const { xAccountCycle, instagramAccountCycle, xKeywordCycle, instagramKeywordCycle } = req.body as {
      xAccountCycle?: string[]; instagramAccountCycle?: string[];
      xKeywordCycle?: string[]; instagramKeywordCycle?: string[];
    };
    const $set: Record<string, unknown> = {};
    if (xAccountCycle !== undefined) $set.xAccountCycle = xAccountCycle;
    if (instagramAccountCycle !== undefined) $set.instagramAccountCycle = instagramAccountCycle;
    if (xKeywordCycle !== undefined) $set.xKeywordCycle = xKeywordCycle;
    if (instagramKeywordCycle !== undefined) $set.instagramKeywordCycle = instagramKeywordCycle;
    if (Object.keys($set).length) await users().updateOne({ _id: userId }, { $set });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// GET /api/state/balance
stateRouter.get("/balance", async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthRequest).userId;
    const userDoc = await users().findOne({ _id: userId }, { projection: { balance: 1, creditMarkup: 1 } });
    const recent = await balanceTransactions()
      .find({ userId })
      .sort({ ts: -1 })
      .limit(50)
      .toArray();
    res.json({
      balance: userDoc?.balance ?? null,
      markup: userDoc?.creditMarkup ?? 20,
      transactions: recent,
    });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// ── Account management ──────────────────────────────────────────────────────

// GET /api/state/account — get account info
stateRouter.get("/account", async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthRequest).userId;
    const user = await users().findOne({ _id: userId });
    if (!user) { res.status(404).json({ error: "User not found" }); return; }
    res.json({ username: user._id, hasPassword: !!user.passwordHash, wallets: (user as any).wallets ?? [] });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// PUT /api/state/account/credentials — set or update password
stateRouter.put("/account/credentials", async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthRequest).userId;
    const { password } = req.body as { password?: string };
    if (!password || password.length < 6) { res.status(400).json({ error: "Password must be at least 6 characters" }); return; }
    const passwordHash = await bcrypt.hash(password, 12);
    await users().updateOne({ _id: userId }, { $set: { passwordHash } });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// POST /api/state/account/link-wallet — link a verified wallet to current account
stateRouter.post("/account/link-wallet", async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthRequest).userId;
    const { sessionId } = req.body as { sessionId?: string };
    if (!sessionId) { res.status(400).json({ error: "sessionId required" }); return; }
    const challenge = await walletChallenges().findOne({ _id: sessionId });
    if (!challenge || challenge.status !== "completed") { res.status(400).json({ error: "Challenge not completed" }); return; }
    const address = challenge.walletAddress;
    const chain = challenge.chain;
    if (!address || !chain) { res.status(400).json({ error: "No wallet in challenge" }); return; }
    const existing = await users().findOne({ "wallets.address": address, _id: { $ne: userId } } as any);
    if (existing) { res.status(409).json({ error: "Wallet already linked to another account" }); return; }
    await users().updateOne({ _id: userId }, { $addToSet: { wallets: { address, chain } } } as any);
    res.json({ ok: true, address, chain });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// DELETE /api/state/account/unlink-wallet
stateRouter.delete("/account/unlink-wallet", async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthRequest).userId;
    const address = req.query.address as string;
    if (!address) { res.status(400).json({ error: "address required" }); return; }
    const user = await users().findOne({ _id: userId });
    if (!user) { res.status(404).json({ error: "User not found" }); return; }
    if (!user.passwordHash && ((user as any).wallets ?? []).length <= 1) {
      res.status(400).json({ error: "Cannot remove last login method. Set a password first." });
      return;
    }
    await users().updateOne({ _id: userId }, { $pull: { wallets: { address } } } as any);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// DELETE /api/state/account — delete the entire account and all associated data
stateRouter.delete("/account", async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthRequest).userId;
    const { confirm } = req.body as { confirm?: string };
    if (confirm !== "DELETE") {
      res.status(400).json({ error: 'Send { confirm: "DELETE" } to confirm' });
      return;
    }
    // Delete all user data
    await Promise.all([
      users().deleteOne({ _id: userId }),
      commentedPosts().deleteMany({ userId }),
      activityLogs().deleteMany({ userId }),
      engagementChecks().deleteMany({ userId }),
      balanceTransactions().deleteMany({ userId }),
      campaigns().deleteMany({ userId }),
      accountStates().deleteMany({ userId }),
      followerSnapshots().deleteMany({ userId }),
      errorLogs().deleteMany({ userId }),
    ]);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});
