import { Router, type Request, type Response } from "express";
import { ObjectId } from "mongodb";
import { requireAuth, type AuthRequest } from "../middleware/requireAuth.js";
import { campaigns, personas, users, commentedPosts, engagementChecks, activityLogs, balanceTransactions, followerSnapshots, trendingSnapshots, type FlowStep } from "../db.js";
import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { broadcast } from "../ws.js";
import { modelPricing } from "../db.js";

// ── Trending context for AI analysis ─────────────────────────────────────────

interface TrendingContext {
  googleTrends: string[];
  redditHot: Array<{ title: string; subreddit: string; score: number }>;
  coinGeckoTrending: Array<{ name: string; symbol: string; marketCapRank: number }>;
  hackerNewsTop: Array<{ title: string; score: number; url: string }>;
  githubTrending: Array<{ name: string; description: string; stars: number; language: string }>;
  devToTop: Array<{ title: string; tags: string[]; reactions: number }>;
  defiLlamaTop: Array<{ name: string; symbol: string; tvl: number; change1d: number; category: string }>;
  dexScreenerTrending: Array<{ name: string; symbol: string; chain: string; volume24h: number; priceChange24h: number }>;
  productHunt: string[];
  lobsters: Array<{ title: string; score: number; tags: string[] }>;
}

async function fetchTrendingContext(
  googleKeywords: string[] = [],
  redditSubs: string[] = [],
  sources: string[] = [],
): Promise<TrendingContext> {
  const result: TrendingContext = {
    googleTrends: [],
    redditHot: [],
    coinGeckoTrending: [],
    hackerNewsTop: [],
    githubTrending: [],
    devToTop: [],
    defiLlamaTop: [],
    dexScreenerTrending: [],
    productHunt: [],
    lobsters: [],
  };

  // Run all fetches in parallel
  // Define all available fetchers — only run the ones requested
  type FetcherKey = "googleTrends" | "reddit" | "coinGecko" | "hackerNews" | "github" | "devTo" | "defiLlama" | "dexScreener" | "productHunt" | "lobsters";

  const fetchers: Record<FetcherKey, () => Promise<void>> = {
    googleTrends: async () => {
      const res = await fetch("https://trends.google.com/trending/rss?geo=US", { signal: AbortSignal.timeout(5000) });
      if (!res.ok) return;
      const xml = await res.text();
      // Handle both CDATA and plain title formats
      const titles = [...xml.matchAll(/<item>[\s\S]*?<title>(?:<!\[CDATA\[)?(.*?)(?:\]\]>)?<\/title>/g)]
        .map(m => m[1]?.trim()).filter(Boolean).slice(0, 30);
      if (googleKeywords.length) {
        const kwLower = googleKeywords.map(k => k.toLowerCase());
        const relevant = titles.filter(t => kwLower.some(k => t.toLowerCase().includes(k) || k.includes(t.toLowerCase())));
        result.googleTrends = [...relevant, ...titles.filter(t => !relevant.includes(t))].slice(0, 20);
      } else {
        result.googleTrends = titles.slice(0, 20);
      }
    },
    reddit: async () => {
      const subs = redditSubs.length ? redditSubs.slice(0, 5) : ["cryptocurrency", "technology"];
      const posts: Array<{ title: string; subreddit: string; score: number }> = [];
      for (const sub of subs) {
        try {
          const res = await fetch(`https://www.reddit.com/r/${encodeURIComponent(sub)}/hot.json?limit=5`, {
            headers: { "User-Agent": "reply-guy-bot/1.0" }, signal: AbortSignal.timeout(5000),
          });
          if (res.ok) {
            const data = await res.json() as { data?: { children?: Array<{ data: { title: string; subreddit: string; score: number } }> } };
            for (const c of data.data?.children ?? []) posts.push({ title: c.data.title, subreddit: c.data.subreddit, score: c.data.score });
          }
        } catch { /* skip */ }
      }
      result.redditHot = posts.sort((a, b) => b.score - a.score).slice(0, 15);
    },
    coinGecko: async () => {
      const res = await fetch("https://api.coingecko.com/api/v3/search/trending", { signal: AbortSignal.timeout(5000) });
      if (!res.ok) return;
      const data = await res.json() as { coins?: Array<{ item: { name: string; symbol: string; market_cap_rank: number } }> };
      result.coinGeckoTrending = (data.coins ?? []).slice(0, 10).map(c => ({
        name: c.item.name, symbol: c.item.symbol, marketCapRank: c.item.market_cap_rank,
      }));
    },
    hackerNews: async () => {
      const idsRes = await fetch("https://hacker-news.firebaseio.com/v0/topstories.json?limitToFirst=10&orderBy=%22$key%22", { signal: AbortSignal.timeout(5000) });
      if (!idsRes.ok) return;
      const ids = (await idsRes.json() as number[]).slice(0, 10);
      const stories = await Promise.all(ids.map(async id => {
        try {
          const r = await fetch(`https://hacker-news.firebaseio.com/v0/item/${id}.json`, { signal: AbortSignal.timeout(3000) });
          if (!r.ok) return null;
          const s = await r.json() as { title?: string; score?: number; url?: string };
          return { title: s.title ?? "", score: s.score ?? 0, url: s.url ?? "" };
        } catch { return null; }
      }));
      result.hackerNewsTop = stories.filter(Boolean) as Array<{ title: string; score: number; url: string }>;
    },
    github: async () => {
      const weekAgo = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10);
      const res = await fetch(`https://api.github.com/search/repositories?q=created:>${weekAgo}&sort=stars&order=desc&per_page=10`, {
        headers: { "Accept": "application/vnd.github.v3+json", "User-Agent": "reply-guy-bot/1.0" }, signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) return;
      const data = await res.json() as { items?: Array<{ full_name: string; description: string; stargazers_count: number; language: string }> };
      result.githubTrending = (data.items ?? []).map(r => ({
        name: r.full_name, description: (r.description ?? "").slice(0, 100), stars: r.stargazers_count, language: r.language ?? "",
      }));
    },
    devTo: async () => {
      const res = await fetch("https://dev.to/api/articles?top=1&per_page=10", { signal: AbortSignal.timeout(5000) });
      if (!res.ok) return;
      const data = await res.json() as Array<{ title: string; tag_list: string[]; public_reactions_count: number }>;
      result.devToTop = data.slice(0, 10).map(a => ({ title: a.title, tags: a.tag_list ?? [], reactions: a.public_reactions_count ?? 0 }));
    },
    defiLlama: async () => {
      const res = await fetch("https://api.llama.fi/protocols", { signal: AbortSignal.timeout(15000) });
      if (!res.ok) return;
      const data = await res.json() as Array<{ name: string; symbol: string; tvl: number; change_1d: number; category: string }>;
      result.defiLlamaTop = data.filter(p => p.change_1d != null).sort((a, b) => (b.change_1d ?? 0) - (a.change_1d ?? 0)).slice(0, 10)
        .map(p => ({ name: p.name, symbol: p.symbol ?? "", tvl: Math.round(p.tvl ?? 0), change1d: Math.round((p.change_1d ?? 0) * 10) / 10, category: p.category ?? "" }));
    },
    dexScreener: async () => {
      const res = await fetch("https://api.dexscreener.com/token-profiles/latest/v1", { signal: AbortSignal.timeout(5000) });
      if (!res.ok) return;
      const data = await res.json() as Array<{ tokenAddress: string; chainId: string; description: string; links?: Array<{ type: string; label?: string }> }>;
      result.dexScreenerTrending = data.slice(0, 10).map(t => ({
        name: t.description?.slice(0, 60) ?? t.tokenAddress?.slice(0, 10) ?? "", symbol: "", chain: t.chainId ?? "", volume24h: 0, priceChange24h: 0,
      }));
    },
    productHunt: async () => {
      const res = await fetch("https://www.producthunt.com/feed", { signal: AbortSignal.timeout(5000) });
      if (!res.ok) return;
      const xml = await res.text();
      // Atom feed uses plain <title> or CDATA
      result.productHunt = [...xml.matchAll(/<entry>[\s\S]*?<title>(?:<!\[CDATA\[)?(.*?)(?:\]\]>)?<\/title>/g)]
        .map(m => m[1]?.trim()).filter(Boolean).slice(0, 10);
      if (!result.productHunt.length) {
        // Fallback: try RSS item format
        result.productHunt = [...xml.matchAll(/<item>[\s\S]*?<title>(?:<!\[CDATA\[)?(.*?)(?:\]\]>)?<\/title>/g)]
          .map(m => m[1]?.trim()).filter(Boolean).slice(0, 10);
      }
    },
    lobsters: async () => {
      const res = await fetch("https://lobste.rs/hottest.json", { signal: AbortSignal.timeout(5000) });
      if (!res.ok) return;
      const data = await res.json() as Array<{ title: string; score: number; tags: string[] }>;
      result.lobsters = data.slice(0, 10).map(p => ({ title: p.title, score: p.score ?? 0, tags: p.tags ?? [] }));
    },
  };

  // Run requested sources in parallel, log errors
  const sourcesToFetch: FetcherKey[] = sources.length
    ? sources.filter((s): s is FetcherKey => s in fetchers)
    : ["googleTrends", "reddit", "coinGecko", "hackerNews", "github"];
  const fetchResults = await Promise.allSettled(sourcesToFetch.map(async (key) => {
    try {
      await fetchers[key]();
    } catch (e) {
      console.log(`[trending] ${key} FAILED: ${(e as Error).message}`);
      throw e;
    }
  }));
  for (let i = 0; i < sourcesToFetch.length; i++) {
    const key = sourcesToFetch[i];
    const r = fetchResults[i];
    if (r.status === "rejected") {
      console.log(`[trending] ${key} rejected: ${r.reason?.message ?? r.reason}`);
    } else {
      const keyMap: Record<string, keyof TrendingContext> = { googleTrends: "googleTrends", reddit: "redditHot", coinGecko: "coinGeckoTrending", hackerNews: "hackerNewsTop", github: "githubTrending", devTo: "devToTop", defiLlama: "defiLlamaTop", dexScreener: "dexScreenerTrending", productHunt: "productHunt", lobsters: "lobsters" };
      const arr = result[keyMap[key]];
      const count = Array.isArray(arr) ? arr.length : 0;
      console.log(`[trending] ${key} OK: ${count} items`);
    }
  }

  return result;
}

// Robust JSON extraction from AI response — handles markdown fences, leading text, etc.
function extractJSON<T>(text: string): T {
  // Try direct parse first
  try { return JSON.parse(text.trim()); } catch { /* continue */ }

  // Strip markdown code fences
  let cleaned = text.replace(/```(?:json)?\s*/gi, "").replace(/```\s*/g, "").trim();
  try { return JSON.parse(cleaned); } catch { /* continue */ }

  // Find the first { and last } — extract the JSON object
  const firstBrace = cleaned.indexOf("{");
  const lastBrace = cleaned.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    const extracted = cleaned.slice(firstBrace, lastBrace + 1);
    try { return JSON.parse(extracted); } catch { /* continue */ }
  }

  // Find first [ and last ] — maybe it's an array
  const firstBracket = cleaned.indexOf("[");
  const lastBracket = cleaned.lastIndexOf("]");
  if (firstBracket >= 0 && lastBracket > firstBracket) {
    const extracted = cleaned.slice(firstBracket, lastBracket + 1);
    try { return JSON.parse(extracted); } catch { /* continue */ }
  }

  throw new Error("Could not extract valid JSON from AI response");
}

export const campaignsRouter = Router();
campaignsRouter.use(requireAuth as (req: Request, res: Response, next: () => void) => void);

function validateFlow(flow: unknown): FlowStep[] | null {
  if (!Array.isArray(flow)) return null;
  for (let i = 0; i < flow.length; i++) {
    const step = flow[i] as Record<string, unknown>;
    if (!["scroll", "account", "keyword", "mentions"].includes(step.type as string)) return null;
    if (i > 0 && (flow[i - 1] as Record<string, unknown>).type === step.type) return null; // no two same consecutive
  }
  return flow as FlowStep[];
}

// GET /api/campaigns  — list all campaigns for current user
campaignsRouter.get("/", async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthRequest).userId;
    const list = await campaigns().find({ userId }).sort({ createdAt: -1 }).toArray();
    res.json(list);
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// GET /api/campaigns/active  — get the single active campaign (if any)
campaignsRouter.get("/active", async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthRequest).userId;
    const campaign = await campaigns().findOne({ userId, status: "active" });
    if (!campaign) { res.json(null); return; }

    // Enrich with per-platform persona text so session.ts doesn't need extra lookups
    const xPid = campaign.xPersonaId ?? campaign.personaId;
    const igPid = campaign.instagramPersonaId ?? campaign.personaId;
    const [xPersona, igPersona] = await Promise.all([
      xPid ? personas().findOne({ _id: xPid, userId }) : null,
      igPid && igPid !== xPid ? personas().findOne({ _id: igPid, userId }) : null,
    ]);
    const xPersonaText = xPersona?.text ?? "";
    const igPersonaText = (igPid === xPid ? xPersona?.text : igPersona?.text) ?? "";

    // Enrich with per-item instructions from user's global pools
    const user = await users().findOne({ _id: userId });
    const enriched = {
      ...campaign,
      personaText: xPersonaText || igPersonaText, // legacy fallback
      xPersonaText,
      instagramPersonaText: igPersonaText,
      xAccountsEnriched: (user?.xAccounts ?? []).filter(a => campaign.xAccounts.some((h: string) => h.replace(/^@/, "").toLowerCase() === a.handle.replace(/^@/, "").toLowerCase())),
      instagramAccountsEnriched: (user?.instagramAccounts ?? []).filter(a => campaign.instagramAccounts.some((h: string) => h.replace(/^@/, "").toLowerCase() === a.handle.replace(/^@/, "").toLowerCase())),
      xKeywordsEnriched: (user?.xKeywords ?? []).filter(k => campaign.xKeywords.some((t: string) => t.toLowerCase() === k.term.toLowerCase())),
      instagramKeywordsEnriched: (user?.instagramKeywords ?? []).filter(k => campaign.instagramKeywords.some((t: string) => t.toLowerCase() === k.term.toLowerCase())),
    };
    res.json(enriched);
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// POST /api/campaigns/generate — AI auto-fills campaign from a brief
// MUST be before /:id
campaignsRouter.post("/generate", async (req: Request, res: Response) => {
  const userId = (req as AuthRequest).userId;
  const { goal, useExistingData } = req.body as { goal: string; useExistingData?: boolean };
  if (!goal?.trim()) { res.status(400).json({ error: "goal is required" }); return; }

  const userDoc = await users().findOne({ _id: userId });
  if (!userDoc) { res.status(404).json({ error: "user not found" }); return; }
  if (!userDoc.aiApiKey && !process.env.DEFAULT_XAI_API_KEY) { res.status(422).json({ error: "No AI API key configured" }); return; }
  if ((userDoc.balance ?? 0) <= 0) { res.status(402).json({ error: "Insufficient balance" }); return; }

  // Return immediately — work happens in background, result sent via WS
  res.json({ accepted: true });

  (async () => {
  try {

    // Step 1: Ask AI what to research
    const step1System = `You are helping set up a social media reply-guy campaign. Choose which data sources to research.

Return ONLY valid JSON (no markdown, no code fences):
{
  "sources": ["googleTrends", "reddit", "coinGecko", "hackerNews"],
  "googleTrendsKeywords": ["keyword1", "keyword2"],
  "redditSubreddits": ["subreddit1", "subreddit2"]
}

Available sources — pick ONLY the ones relevant:

CONFIGURABLE (you provide search params):
- "googleTrends" — trending searches filtered by YOUR keywords. Provide googleTrendsKeywords.
- "reddit" — hot posts from YOUR chosen subreddits. Provide redditSubreddits.

AUTOMATIC (no config needed, just include in sources array):
- "coinGecko" — returns currently trending crypto coins/tokens
- "hackerNews" — returns top 10 stories on Hacker News right now
- "github" — returns trending repositories by stars this week
- "devTo" — returns top dev articles today
- "defiLlama" — returns DeFi protocols with biggest 24h TVL changes
- "dexScreener" — returns trending token profiles on DEXes
- "productHunt" — returns today's top product launches
- "lobsters" — returns top dev/tech articles (HN alternative)

Rules:
- Pick 3-6 sources most relevant to the brief's niche
- googleTrendsKeywords: 3-5 niche-specific keywords (REQUIRED if "googleTrends" in sources)
- redditSubreddits: 3-5 specific subreddit names without r/ (REQUIRED if "reddit" in sources)
- Be specific — "cryptocurrency" is too broad, "defi" or "solana" is better`;

    const step1Result = await callCampaignAI(userDoc, step1System, `Campaign brief: ${goal.trim()}`, 4096, "generate-step1-research");
    let totalCost = step1Result.cost;

    let trendingData: TrendingContext = { googleTrends: [], redditHot: [], coinGeckoTrending: [], hackerNewsTop: [], githubTrending: [], devToTop: [], defiLlamaTop: [], dexScreenerTrending: [], productHunt: [], lobsters: [] };
    try {
      const queries = extractJSON<{ sources?: string[]; googleTrendsKeywords?: string[]; redditSubreddits?: string[] }>(step1Result.text);
      trendingData = await fetchTrendingContext(queries.googleTrendsKeywords ?? [], queries.redditSubreddits ?? [], queries.sources ?? []);
    } catch (e) {
      console.log(`[campaign-generate] Trend fetch failed: ${(e as Error).message}`);
    }

    // Inject X scraped trending if available
    try {
      const xTrendSnap = await trendingSnapshots().findOne({ userId }, { sort: { scrapedAt: -1 } });
      if (xTrendSnap?.trends?.length) {
        const ageMs = Date.now() - new Date(xTrendSnap.scrapedAt).getTime();
        if (ageMs < 24 * 60 * 60 * 1000) {
          (trendingData as unknown as Record<string, unknown>).xTrending = xTrendSnap.trends;
        }
      }
    } catch { /* non-critical */ }

    // Log what we got — both to console and activity logs
    const trendCounts = Object.entries(trendingData).map(([k, v]) => `${k}:${Array.isArray(v) ? v.length : 0}`).join(", ");
    console.log(`[campaign-generate] Trends fetched: ${trendCounts}`);
    try {
      await activityLogs().insertOne({
        _id: new ObjectId().toHexString(), userId, ts: new Date(), level: "info",
        platform: "system", context: "campaign-ai",
        message: `[campaign-ai] generate-trends-fetched`,
        payload: { label: "generate-trends-fetched", trendCounts, trendingData },
      });
    } catch { /* non-critical */ }

    // Step 2: Gather existing performance data (if requested) + Generate full campaign config
    const includeExisting = useExistingData !== false;
    const allComments = includeExisting ? await commentedPosts().find({ userId, postUrl: { $exists: true } }).toArray() : [];
    const allEngDocs = allComments.length
      ? await engagementChecks().find({ userId, status: "done", postId: { $in: allComments.map(d => d._id.split(":").slice(2).join(":")) } }).toArray()
      : [];
    type EngResult = { commentFound: boolean; commentLikes: number; commentReplies: number };
    const engMap = new Map<string, Record<string, EngResult | null>>();
    for (const e of allEngDocs) {
      if (!engMap.has(e.postId)) engMap.set(e.postId, {});
      engMap.get(e.postId)![e.checkType] = e.result ?? null;
    }
    type PerDayEntry = { count: number; rating: number; platform: string; perDay: Record<string, { x: number; instagram: number }> };
    const acctStats: Record<string, PerDayEntry> = {};
    const kwStats: Record<string, PerDayEntry> = {};
    for (const d of allComments) {
      const nativeId = d._id.split(":").slice(2).join(":");
      const eng = engMap.get(nativeId) ?? {};
      const vals = Object.values(eng).filter((v): v is EngResult => v !== null && v.commentFound);
      const best = vals.length ? vals[vals.length - 1] : null;
      const views = (best as unknown as Record<string, number>)?.commentViews ?? 0;
      const likes = best?.commentLikes ?? 0;
      const plat = d.platform ?? "unknown";
      const day = d.commentedAt.toISOString().slice(0, 10);
      if (d.accountHandle) {
        const aKey = `${plat}:${d.accountHandle}`;
        if (!acctStats[aKey]) acctStats[aKey] = { count: 0, rating: 0, platform: plat, perDay: {} };
        const s = acctStats[aKey];
        s.count++;
        s.rating = Math.round(((s.rating * (s.count - 1) + (plat === "instagram" ? likes : views)) / s.count) * 10) / 10;
        if (!s.perDay[day]) s.perDay[day] = { x: 0, instagram: 0 };
        if (plat === "x") s.perDay[day].x++; else s.perDay[day].instagram++;
      }
      if (d.searchTerm) {
        const kKey = `${plat}:${d.searchTerm}`;
        if (!kwStats[kKey]) kwStats[kKey] = { count: 0, rating: 0, platform: plat, perDay: {} };
        const s = kwStats[kKey];
        s.count++;
        s.rating = Math.round(((s.rating * (s.count - 1) + (plat === "instagram" ? likes : views)) / s.count) * 10) / 10;
        if (!s.perDay[day]) s.perDay[day] = { x: 0, instagram: 0 };
        if (plat === "x") s.perDay[day].x++; else s.perDay[day].instagram++;
      }
    }
    const buildList = (items: Array<{ handle?: string; term?: string; instructions?: string[]; enabled?: boolean }>, statsMap: Record<string, PerDayEntry>, keyFn: (i: typeof items[0]) => string, platform: string) => {
      const proven: Array<Record<string, unknown>> = [];
      const unused: string[] = [];
      for (const item of items) {
        const key = keyFn(item);
        const stats = statsMap[`${platform}:${key}`] ?? statsMap[`${platform}:${key.replace(/^@/, "")}`];
        if (stats && stats.count > 0) {
          proven.push({ ...(item.handle !== undefined ? { handle: key } : { term: key }), instructions: (item as { instructions?: string[] }).instructions ?? [], ...stats });
        } else {
          unused.push(key);
        }
      }
      return { proven, unused };
    };
    const xAcctData = buildList(userDoc.xAccounts ?? [], acctStats, a => a.handle ?? "", "x");
    const igAcctData = buildList(userDoc.instagramAccounts ?? [], acctStats, a => a.handle ?? "", "instagram");
    const xKwData = buildList(userDoc.xKeywords ?? [], kwStats, k => k.term ?? "", "x");
    const igKwData = buildList(userDoc.instagramKeywords ?? [], kwStats, k => k.term ?? "", "instagram");
    const existingData = {
      xAccounts: { proven: xAcctData.proven, unused: xAcctData.unused },
      instagramAccounts: { proven: igAcctData.proven, unused: igAcctData.unused },
      xKeywords: { proven: xKwData.proven, unused: xKwData.unused },
      instagramKeywords: { proven: igKwData.proven, unused: igKwData.unused },
    };

    const step2System = `<role>You are an expert social media strategist building a reply-guy campaign from scratch.</role>

<context>
The user gave you a campaign brief describing what they want. You have trending data from multiple sources and their existing account/keyword performance history. Build a complete campaign configuration.

IMPORTANT: The persona and instructions you write will be executed by a DIFFERENT AI model — ${userDoc.aiProvider ?? process.env.DEFAULT_AI_PROVIDER ?? "xai"} ${userDoc.aiModel ?? "grok-4-1-fast-reasoning"} (via xAI/Grok or similar). This model will read the persona and instructions, then generate actual comments on social media posts.

Write the persona and instructions in a way that works well as prompts for that specific model:
${userDoc.aiProvider === "xai" ? "- Grok tends to be naturally casual and rebellious — lean into that energy in the persona instead of fighting it. Be direct with instructions, Grok responds well to clear rules and examples." : ""}${userDoc.aiProvider === "anthropic" ? "- Claude follows instructions precisely — be very specific about what to do AND what not to do. Use examples to anchor the voice." : ""}${userDoc.aiProvider === "openai" ? "- GPT models benefit from explicit style rules and example outputs. Be detailed about tone markers." : ""}${userDoc.aiProvider === "gemini" ? "- Gemini responds well to structured personas with clear sections. Use examples heavily." : ""}
- The more specific and example-rich the persona is, the more consistent the output will be across hundreds of comments.
- Instructions per account/keyword should be written as direct rules the executing model will follow when generating a comment.
</context>

<system_architecture>
<sessions>
- The bot runs in a SINGLE BROWSER per platform, looping: flow → idle → flow → idle.
- X and Instagram run their own independent loops IN PARALLEL.
- During flow: executes mentions, keyword search, scroll steps.
- During idle: doom scrolls the home feed, monitors notifications, runs engagement checks.
- sessionInterval controls the total cycle time (flow + idle) in minutes.
</sessions>

<x_accounts>
- X accounts are monitored via the NOTIFICATION BADGE during both flow scrolls and idle mode.
- The bot checks the notification bell every ~5 seconds while scrolling.
- When a tracked account posts, the bot replies within ~90 seconds — huge early-mover advantage.
- X accounts are NOT in the flow steps (no "account" step in xFlow). They are handled via notifications.
</x_accounts>

<instagram_accounts>
- Instagram accounts are visited during sessions via "account" flow steps.
- Less immediate than X — timing depends on session interval.
</instagram_accounts>

<keywords>
- Both platforms search keywords during sessions.
- Each search finds ~25 recent posts, picks one to comment on.
</keywords>

<rate_limits>
- Each platform has its own comment rate limit: max N comments per M hours.
- xMaxCommentsPerWindow / xCommentWindowHours — rate limit for X (default: 3 per 2h).
- igMaxCommentsPerWindow / igCommentWindowHours — rate limit for Instagram (default: 3 per 2h).
- ALL comment actions count toward the limit: mentions, account comments, keyword comments, notification replies.
- When the limit is reached, the bot continues doom scrolling and engagement checks but stops posting comments until the window resets.
- Conservative (2-3 per 2h): safest, best for new accounts or after suspensions.
- Moderate (4-5 per 2h): balanced volume and safety.
- Aggressive (6-8 per 2h): high volume, higher detection risk.
</rate_limits>

<search_filters>
- xMinFollowersForSearch: minimum follower count for X keyword search post authors. Default 100K. Set 0 to disable.
- igMinFollowersForSearch: minimum follower count for Instagram keyword search post authors. Default 0 (disabled — IG search doesn't show author info easily).
- xMaxPostAgeMinutes: skip X keyword search posts older than this many minutes. Default 60 min. Set 0 to disable. (Instagram search doesn't expose post timestamps so this is X-only.)
</search_filters>

<flow_rules>
- Each platform has its own flow: xFlow and instagramFlow.
- Step types: mentions, account (IG only), keyword, scroll (between actions).
- Each type appears AT MOST ONCE. No time limit — steps don't compete.
- xFlow: mentions → scroll → keyword → scroll (NEVER include account)
- instagramFlow: mentions → scroll → account → scroll → keyword → scroll
- "count" means how many items to process PER SESSION. keyword count=3 means "search 3 different keywords and comment on one post per keyword" — so 3 comments from keywords per session.
- account count=2 means "visit 2 tracked accounts and comment on their latest post" — so 2 comments from accounts per session.
- mentions count=5 means "reply to up to 5 recent mentions".
- Higher counts = more comments per session = more volume but more detection risk.
</flow_rules>

<session_interval>
- 30–60 min = aggressive (high volume, higher detection risk)
- 45–90 min = balanced (recommended for most campaigns)
- 60–120 min = conservative (established accounts, safety first)
</session_interval>

<comment_cooldown>
- After each comment, the bot scrolls the home feed for a random duration before the next comment.
- This prevents rapid-fire commenting (5 comments in 2 minutes looks bot-like).
- commentCooldown is a min/max range in SECONDS.
- 120–240 (2–4 min) = aggressive but reasonable
- 180–360 (3–6 min) = balanced (recommended)
- 300–600 (5–10 min) = conservative, very natural
- This does NOT apply to X account comments via the notification monitor (speed matters there).
</comment_cooldown>
</system_architecture>

<platform_algorithm_knowledge>
<x_algorithm>
- X heavily favors EARLY replies. First 5-10 replies get 10-100x more impressions.
- Our notification monitor lands comments in ~90 seconds — massive advantage.
- Replies that get likes/replies/reposts get pushed higher in threads.
- Questions and contrarian takes outperform agreements.
- The accounts we pick MUST tweet multiple times per day so we constantly have new posts to comment on.
- Accounts with 500K+ followers give us the biggest audience per comment.
</x_algorithm>

<instagram_algorithm>
- Instagram prioritizes comments from accounts that regularly interact with the poster.
- Substantive comments get more likes than short/generic ones.
- Comments in first hour get more visibility.
- Quality matters more than speed on Instagram.
- The accounts we pick MUST have massive comment sections (200+ comments per post) so our comment gets eyeballs.
- Accounts with 1M+ followers are the sweet spot — huge reach, active communities.
- Small/niche accounts are a waste of our bot's time and money.
</instagram_algorithm>
</platform_algorithm_knowledge>

<comment_quality_guide>
<high_performing>
- Specific questions about the post content
- Contrarian takes with substance
- Witty observations that extend the post's point
- Adding new info the poster didn't mention
- Short punchy takes that provoke replies
</high_performing>

<low_performing>
- Generic praise ("great post!", "this is fire")
- Repeating the post's content
- Self-promotional comments
- Comments that could apply to any post
- Corporate/LinkedIn tone
</low_performing>
</comment_quality_guide>

<instructions>
First, think through your campaign design inside <reasoning> tags:
1. What is the campaign's core niche and target audience?
2. Which existing accounts/keywords are proven performers to reuse?
3. What trending topics align with this niche?
4. What persona voice would resonate on X? What about on Instagram? How should they differ?
5. What comment style gets engagement in this niche?
6. What flow and timing balance volume with safety?
7. For EACH account you plan to suggest — ask yourself: "Am I 100% sure this handle is correct, this person/brand is active, and they post frequently?" If the answer is not a confident YES, drop it.
8. Look at the trending data — are any real account handles mentioned? Those are confirmed active.

Then output the campaign config as a JSON object.

Your response format MUST be:
<reasoning>
Your thinking here... (include your account selection reasoning — why each account qualifies)
</reasoning>

Then the JSON (no code fences):
</instructions>

<output_schema>
{
  "name": "short campaign name (2-4 words)",
  "xAccounts": [{ "handle": "accountname", "instructions": ["instruction1", "instruction2"] }],
  "instagramAccounts": [{ "handle": "accountname", "instructions": ["instruction1"] }],
  "xKeywords": [{ "term": "keyword", "instructions": ["focus on..."] }],
  "instagramKeywords": [{ "term": "keyword", "instructions": ["focus on..."] }],
  "xPersona": "full X/Twitter persona in markdown — identity, voice rules, style, topics, 10+ example comments tailored for X",
  "instagramPersona": "full Instagram persona in markdown — same identity but adapted for Instagram's tone and style",
  "xFlow": [{"type":"mentions","count":5},{"type":"scroll","durationSecMin":60,"durationSecMax":120},{"type":"keyword","count":1},{"type":"scroll","durationSecMin":60,"durationSecMax":120}],
  "instagramFlow": [{"type":"mentions","count":3},{"type":"scroll","durationSecMin":60,"durationSecMax":120},{"type":"account","count":1},{"type":"scroll","durationSecMin":60,"durationSecMax":120},{"type":"keyword","count":1},{"type":"scroll","durationSecMin":60,"durationSecMax":120}],
  "sessionInterval": { "min": 45, "max": 90 },
  "commentCooldown": { "min": 180, "max": 360 },
  "xMaxCommentsPerWindow": 3,
  "xCommentWindowHours": 2,
  "igMaxCommentsPerWindow": 3,
  "igCommentWindowHours": 2,
  "xMinFollowersForSearch": 100000,
  "igMinFollowersForSearch": 0,
  "xMaxPostAgeMinutes": 60
}
</output_schema>

<rules>
<accounts>
- Suggest 10-15 X accounts and 8-12 Instagram accounts.
- ABSOLUTE RULE: Only suggest accounts you are 100% CERTAIN about. You must know:
  1. The EXACT handle (not guessing — you've seen this handle referenced many times in your training data)
  2. They are CURRENTLY ACTIVE (not retired, banned, rebranded, or inactive)
  3. They are a MAJOR figure — if you have to think about whether they're well-known enough, they're not
- Think of the TOP accounts that EVERYONE in this niche follows. The obvious, household-name choices. Not hidden gems, not up-and-comers. The biggest, most active, most followed accounts.

FOR X (TWITTER):
- The #1 priority is POST FREQUENCY. Our notification monitor watches for new posts and comments within 90 seconds. An account that posts once a week is useless.
- ONLY suggest accounts that tweet MULTIPLE TIMES PER DAY. Think: prolific posters who never stop tweeting.
- Must have 500K+ followers. We want accounts where our reply gets seen by thousands.
- Must post ORIGINAL content — accounts that mostly retweet are useless to us.
- Think: major news outlets (CoinDesk, The Block, Decrypt for crypto), prolific founders who tweet 10+ times/day (like Vitalik, CZ, etc for crypto), popular commentators with massive reach.
- DO NOT suggest podcast accounts, media companies that rarely tweet, or personal accounts that post once a day.

FOR INSTAGRAM:
- The #1 priority is COMMENT SECTION SIZE. Our comment is invisible if the post gets 10 comments.
- ONLY suggest accounts where posts get 1000+ likes and 200+ comments MINIMUM.
- Must have 1M+ followers. Smaller accounts dont have enough comment activity.
- Think: the BIGGEST names. For crypto that means exchanges (Binance, Coinbase), top influencers with millions of followers, major brands.
- Celebrity-tier accounts are ideal — their comment sections are where the eyeballs are.
- DO NOT suggest niche influencers, micro-influencers, or accounts under 500K followers.

GENERAL:
- Reuse proven high-performing accounts from existing data. Avoid accounts with 0 rating after 3+ comments.
- Each account needs specific, actionable instructions (not generic "be funny").
- If you can only think of 5 great X accounts, suggest 5. NEVER pad the list with guessed or uncertain handles.
- EVERY account you suggest will be verified by opening a real browser and visiting the profile. If the handle is wrong, the account gets removed and your suggestion was wasted. So only suggest handles you have seen referenced MANY times in your training data.
- The trending data you received may mention accounts — use those if they fit the criteria above.
- The existing keyword performance data may include sample comments with "postAuthor" and engagement stats — these are REAL accounts whose posts were found via keyword search. If a comment on their post got high views/likes, that account is a strong candidate for direct tracking regardless of how often it appeared.
</accounts>

<keywords>
- Suggest 4-6 keywords per platform.
- Keywords should be specific enough to find relevant posts but broad enough to have volume.
- Keywords that are too broad (e.g. "crypto") return irrelevant posts. Keywords that are too niche return nothing.
- Good keywords target active conversations: trending topics, specific projects/products, current events in the niche.
- Use the trending data to pick keywords that are HOT RIGHT NOW — not just evergreen terms. If Google Trends shows "solana etf" is trending, thats a keyword.
- X keywords and Instagram keywords should be DIFFERENT. X is real-time conversation, Instagram is visual content. The same keyword may work differently on each.
- Instructions should tell the AI HOW to comment on posts about this topic — what angle to take, what expertise to show, what tone to use. Not just "engage with crypto content."
- Reuse proven high-performing keywords from existing data.
</keywords>

<persona>
- You MUST generate TWO separate personas: one for X (Twitter) and one for Instagram.
- Same core identity but different voice/tone adapted for each platform.
- X persona: more punchy, controversial, hot-takes, rapid-fire. X rewards boldness and speed. Comments are shorter, punchier.
- Instagram persona: more thoughtful, supportive, community-oriented. Instagram rewards depth and engagement. Comments can be slightly longer and more considered.
- Each persona: at least 300 words with clear structure.
- Must include: core identity, voice rules, style rules, topics of expertise, things to never do, and 10+ example comments.
- Example comments should demonstrate the range of the persona across different contexts.
- The persona should feel like a real person, not a bot or a marketing department.
- CRITICAL STYLE RULES that MUST be in every persona's style section:
  - NEVER use double dashes -- or em dashes — in any comment. Use ... for pauses or start a new sentence.
  - NEVER use semicolons.
  - Apostrophes in contractions are optional. "dont" "cant" "wont" "isnt" "youre" all work without apostrophes. This makes comments feel more casual and human.
  - Dont overuse commas. Write like you text not like an essay. Short punchy sentences instead of long comma-heavy ones.
  - Use ... sparingly for natural pauses instead of dashes.
  - These rules prevent the output from looking AI-generated. Include them explicitly in the style rules section of BOTH personas.
- Example comments in the persona must also follow these rules (no dashes, casual punctuation).
</persona>

<flow_and_settings>
- You MUST include xFlow and instagramFlow arrays. These define the bot's session behavior.
- You MUST include sessionInterval, commentCooldown, and all rate limit fields (xMaxCommentsPerWindow, xCommentWindowHours, igMaxCommentsPerWindow, igCommentWindowHours, xMinFollowersForSearch, igMinFollowersForSearch, xMaxPostAgeMinutes).
- Flow steps alternate between action types (mentions, account, keyword) and scroll steps. Never put two of the same type back-to-back.
- X flow should NEVER include "account" steps (X uses notification monitoring, not account visiting).
- Adjust timing based on campaign aggressiveness: aggressive campaigns = shorter intervals, conservative = longer.
</flow_and_settings>

<general>
- Use trending data to inform suggestions — pick what's currently active in the niche.
- Instructions should be specific: "comment on their DeFi protocol analysis with your own yield farming experience" not "engage with crypto content."
- Consider the campaign brief carefully — match the tone and goals described.
- ALL fields in the output schema are REQUIRED. Do not omit any field.
</general>
</rules>`;

    const existingSection = includeExisting
      ? `\n\n<existing_data>\nProven items have per-day stats and engagement ratings. Unused items are configured but have no history.\n${JSON.stringify(existingData, null, 2)}\n</existing_data>`
      : "";
    const userHandles = [
      userDoc.xHandle ? `X/Twitter: @${userDoc.xHandle}` : null,
      userDoc.instagramHandle ? `Instagram: @${userDoc.instagramHandle}` : null,
    ].filter(Boolean);
    const userHandleSection = userHandles.length
      ? `\n\n<user_handles>\nThis campaign is for the following account(s):\n${userHandles.join("\n")}\nNEVER suggest these handles as accounts to monitor — they are the user's OWN accounts.\n</user_handles>`
      : "";
    const step2User = `<brief>${goal.trim()}</brief>${userHandleSection}${existingSection}\n\n<trending>\n${JSON.stringify(trendingData, null, 2)}\n</trending>`;
    const step2Result = await callCampaignAI(userDoc, step2System, step2User, 32000, "generate-step2-config", undefined, (pct) => {
      broadcast("campaign-ai-progress", userId, { step: "generate", pct });
    });
    totalCost += step2Result.cost;

    // Debit balance
    if (totalCost > 0) {
      const markup = userDoc.creditMarkup ?? 20;
      const debit = parseFloat((totalCost * markup).toFixed(8));
      await users().updateOne({ _id: userId }, { $inc: { balance: -debit } });
      await balanceTransactions().insertOne({
        _id: new ObjectId().toHexString(), userId, type: "debit",
        amount: -debit, realCostUsd: parseFloat(totalCost.toFixed(8)),
        description: `Campaign generation (${userDoc.aiModel ?? "default"})`,
        ts: new Date(),
      });
      const updated = await users().findOne({ _id: userId }, { projection: { balance: 1 } });
      broadcast("balance-updated", userId, { balance: updated?.balance ?? 0 });
    }

    let config;
    try {
      config = extractJSON(step2Result.text);
    } catch {
      broadcast("campaign-ai-error", userId, { error: "AI returned invalid JSON", raw: step2Result.text?.slice(0, 2000) });
      return;
    }

    broadcast("campaign-ai-result", userId, {
      type: "generate",
      config,
      costUsd: parseFloat(totalCost.toFixed(8)),
      trendsFound: {
        google: trendingData.googleTrends.length,
        reddit: trendingData.redditHot.length,
        coingecko: trendingData.coinGeckoTrending.length,
        hackernews: trendingData.hackerNewsTop.length,
        github: trendingData.githubTrending.length,
        devto: trendingData.devToTop.length,
        defillama: trendingData.defiLlamaTop.length,
        dexscreener: trendingData.dexScreenerTrending.length,
        producthunt: trendingData.productHunt.length,
        lobsters: trendingData.lobsters.length,
      },
    });
  } catch (err) {
    broadcast("campaign-ai-error", userId, { error: String((err as Error)?.message ?? err) });
  }
  })();
});

// GET /api/campaigns/ratings — global account/keyword ratings across all comments
// MUST be before /:id to avoid Express matching "ratings" as an id
campaignsRouter.get("/ratings", async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthRequest).userId;
    const from = req.query.from as string | undefined;
    const to = req.query.to as string | undefined;
    const dateFilter: Record<string, unknown> = {};
    if (from) dateFilter.$gte = new Date(from);
    if (to) dateFilter.$lte = new Date(to + "T23:59:59.999Z");
    const query: Record<string, unknown> = { userId, postUrl: { $exists: true }, commentText: { $exists: true } };
    if (Object.keys(dateFilter).length) query.commentedAt = dateFilter;
    const docs = await commentedPosts().find(query).toArray();
    const postIds = docs.map(d => d._id.split(":").slice(2).join(":"));
    const engDocs = postIds.length
      ? await engagementChecks().find({ userId, postId: { $in: postIds }, status: "done" }).toArray()
      : [];

    type EngResult = { commentFound: boolean; commentLikes: number; commentReplies: number };
    const engByPostId = new Map<string, Record<string, EngResult | null>>();
    for (const e of engDocs) {
      if (!engByPostId.has(e.postId)) engByPostId.set(e.postId, {});
      engByPostId.get(e.postId)![e.checkType] = e.result ?? null;
    }

    type RatedEntry = { count: number; totalViews: number; totalLikes: number; rating: number; platform: string };
    // Key by "platform:handle" so X and IG ratings are separate
    const accountsByPlat: Record<string, RatedEntry> = {};
    const keywordsByPlat: Record<string, RatedEntry> = {};

    for (const d of docs) {
      const nativePostId = d._id.split(":").slice(2).join(":");
      const eng = engByPostId.get(nativePostId) ?? {};
      const engValues = Object.values(eng).filter((v): v is EngResult => v !== null && v.commentFound);
      const best = engValues.length ? engValues.reduce((a, b) => ((b as unknown as Record<string,number>)?.commentViews ?? 0) > ((a as unknown as Record<string,number>)?.commentViews ?? 0) ? b : a) : null;
      const views = (best as unknown as Record<string,number>)?.commentViews ?? 0;
      const likes = best?.commentLikes ?? 0;
      const plat = d.platform ?? "unknown";

      if (d.accountHandle) {
        const key = `${plat}:${d.accountHandle}`;
        if (!accountsByPlat[key]) accountsByPlat[key] = { count: 0, totalViews: 0, totalLikes: 0, rating: 0, platform: plat };
        accountsByPlat[key].count++;
        accountsByPlat[key].totalViews += views;
        accountsByPlat[key].totalLikes += likes;
      }
      if (d.searchTerm) {
        const key = `${plat}:${d.searchTerm}`;
        if (!keywordsByPlat[key]) keywordsByPlat[key] = { count: 0, totalViews: 0, totalLikes: 0, rating: 0, platform: plat };
        keywordsByPlat[key].count++;
        keywordsByPlat[key].totalViews += views;
        keywordsByPlat[key].totalLikes += likes;
      }
    }
    for (const d of Object.values(accountsByPlat)) {
      d.rating = d.count > 0 ? Math.round((d.platform === "instagram" ? d.totalLikes : d.totalViews) / d.count * 10) / 10 : 0;
    }
    for (const d of Object.values(keywordsByPlat)) {
      d.rating = d.count > 0 ? Math.round((d.platform === "instagram" ? d.totalLikes : d.totalViews) / d.count * 10) / 10 : 0;
    }

    // Split into per-platform maps for the client: { "x": { "bitcoin": {...} }, "instagram": { "bitcoin": {...} } }
    const accounts: Record<string, Record<string, RatedEntry>> = { x: {}, instagram: {} };
    const keywords: Record<string, Record<string, RatedEntry>> = { x: {}, instagram: {} };
    for (const [key, val] of Object.entries(accountsByPlat)) {
      const [plat, ...rest] = key.split(":");
      const handle = rest.join(":");
      if (!accounts[plat]) accounts[plat] = {};
      accounts[plat][handle] = val;
    }
    for (const [key, val] of Object.entries(keywordsByPlat)) {
      const [plat, ...rest] = key.split(":");
      const term = rest.join(":");
      if (!keywords[plat]) keywords[plat] = {};
      keywords[plat][term] = val;
    }

    res.json({ accounts, keywords });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// GET /api/campaigns/:id
campaignsRouter.get("/:id", async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthRequest).userId;
    const campaign = await campaigns().findOne({ _id: req.params.id, userId });
    if (!campaign) { res.status(404).json({ error: "not found" }); return; }
    res.json(campaign);
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// POST /api/campaigns  — create
campaignsRouter.post("/", async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthRequest).userId;
    const body = req.body as {
      name?: string;
      personaId?: string;
      xPersonaId?: string;
      instagramPersonaId?: string;
      goal?: string;
      xAccounts?: string[];
      instagramAccounts?: string[];
      xKeywords?: string[];
      instagramKeywords?: string[];
      flow?: unknown;
      xFlow?: unknown;
      instagramFlow?: unknown;
      commentCooldownMin?: number;
      commentCooldownMax?: number;
      sessionIntervalMin?: number;
      sessionIntervalMax?: number;
      xMaxCommentsPerWindow?: number;
      xCommentWindowHours?: number;
      igMaxCommentsPerWindow?: number;
      igCommentWindowHours?: number;
      xMinFollowersForSearch?: number;
      igMinFollowersForSearch?: number;
      xMaxPostAgeMinutes?: number;
    };

    if (!body.name?.trim()) { res.status(400).json({ error: "name is required" }); return; }
    // At least one persona required (either legacy or per-platform)
    const hasPersona = body.personaId || body.xPersonaId || body.instagramPersonaId;
    if (!hasPersona) { res.status(400).json({ error: "At least one persona is required" }); return; }

    // Validate persona IDs exist
    const pidsToCheck = [body.personaId, body.xPersonaId, body.instagramPersonaId].filter(Boolean) as string[];
    const uniquePids = [...new Set(pidsToCheck)];
    for (const pid of uniquePids) {
      const p = await personas().findOne({ _id: pid, userId });
      if (!p) { res.status(400).json({ error: `persona not found: ${pid}` }); return; }
    }

    const flow = validateFlow(body.flow ?? []);
    if (flow === null) { res.status(400).json({ error: "invalid flow: check step types and no two consecutive same type" }); return; }
    const xFlow = body.xFlow ? validateFlow(body.xFlow) : null;
    if (body.xFlow && xFlow === null) { res.status(400).json({ error: "invalid X flow" }); return; }
    const instagramFlow = body.instagramFlow ? validateFlow(body.instagramFlow) : null;
    if (body.instagramFlow && instagramFlow === null) { res.status(400).json({ error: "invalid Instagram flow" }); return; }

    const _id = new ObjectId().toHexString();
    const now = new Date();
    const baseEditId = new ObjectId().toHexString();
    await campaigns().insertOne({
      _id,
      userId,
      name: body.name.trim(),
      status: "draft",
      personaId: body.personaId ?? body.xPersonaId ?? body.instagramPersonaId ?? "",
      ...(body.xPersonaId ? { xPersonaId: body.xPersonaId } : {}),
      ...(body.instagramPersonaId ? { instagramPersonaId: body.instagramPersonaId } : {}),
      ...(body.goal !== undefined ? { goal: body.goal.trim() } : {}),
      xAccounts: body.xAccounts ?? [],
      instagramAccounts: body.instagramAccounts ?? [],
      xKeywords: body.xKeywords ?? [],
      instagramKeywords: body.instagramKeywords ?? [],
      flow,
      ...(xFlow ? { xFlow } : {}),
      ...(instagramFlow ? { instagramFlow } : {}),
      ...(body.sessionIntervalMin ? { sessionIntervalMin: body.sessionIntervalMin } : {}),
      ...(body.sessionIntervalMax ? { sessionIntervalMax: body.sessionIntervalMax } : {}),
      ...(body.commentCooldownMin ? { commentCooldownMin: body.commentCooldownMin } : {}),
      ...(body.commentCooldownMax ? { commentCooldownMax: body.commentCooldownMax } : {}),
      ...(body.xMaxCommentsPerWindow ? { xMaxCommentsPerWindow: body.xMaxCommentsPerWindow } : {}),
      ...(body.xCommentWindowHours ? { xCommentWindowHours: body.xCommentWindowHours } : {}),
      ...(body.igMaxCommentsPerWindow ? { igMaxCommentsPerWindow: body.igMaxCommentsPerWindow } : {}),
      ...(body.igCommentWindowHours ? { igCommentWindowHours: body.igCommentWindowHours } : {}),
      ...(body.xMinFollowersForSearch ? { xMinFollowersForSearch: body.xMinFollowersForSearch } : {}),
      ...(body.igMinFollowersForSearch ? { igMinFollowersForSearch: body.igMinFollowersForSearch } : {}),
      ...(body.xMaxPostAgeMinutes ? { xMaxPostAgeMinutes: body.xMaxPostAgeMinutes } : {}),
      edits: [{ id: baseEditId, name: "Base", ts: now }],
      currentEditId: baseEditId,
      createdAt: now,
      updatedAt: now,
    });
    res.status(201).json({ _id });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// PUT /api/campaigns/:id  — update (name, persona, accounts, keywords, flow, status)
campaignsRouter.put("/:id", async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthRequest).userId;
    const body = req.body as {
      name?: string;
      status?: string;
      personaId?: string;
      xPersonaId?: string;
      instagramPersonaId?: string;
      goal?: string;
      editName?: string;
      xAccounts?: string[];
      instagramAccounts?: string[];
      xKeywords?: string[];
      instagramKeywords?: string[];
      flow?: unknown;
      xFlow?: unknown;
      instagramFlow?: unknown;
      commentCooldownMin?: number;
      commentCooldownMax?: number;
      sessionIntervalMin?: number;
      sessionIntervalMax?: number;
      xMaxCommentsPerWindow?: number;
      xCommentWindowHours?: number;
      igMaxCommentsPerWindow?: number;
      igCommentWindowHours?: number;
      xMinFollowersForSearch?: number;
      igMinFollowersForSearch?: number;
      xMaxPostAgeMinutes?: number;
    };

    // If activating this campaign, deactivate any currently active one first
    if (body.status === "active") {
      await campaigns().updateMany(
        { userId, status: "active", _id: { $ne: String(req.params.id) } },
        { $set: { status: "paused", updatedAt: new Date() } },
      );
    }

    // Validate any persona IDs
    const personaIdsToCheck = [body.personaId, body.xPersonaId, body.instagramPersonaId].filter(Boolean) as string[];
    for (const pid of [...new Set(personaIdsToCheck)]) {
      const p = await personas().findOne({ _id: pid, userId });
      if (!p) { res.status(400).json({ error: `persona not found: ${pid}` }); return; }
    }

    const updateFields: Record<string, unknown> = { updatedAt: new Date() };
    if (body.name?.trim()) updateFields.name = body.name.trim();
    if (body.status) updateFields.status = body.status;
    if (body.personaId) updateFields.personaId = body.personaId;
    if (body.xPersonaId !== undefined) updateFields.xPersonaId = body.xPersonaId || null;
    if (body.instagramPersonaId !== undefined) updateFields.instagramPersonaId = body.instagramPersonaId || null;
    if (body.xAccounts !== undefined) updateFields.xAccounts = body.xAccounts;
    if (body.instagramAccounts !== undefined) updateFields.instagramAccounts = body.instagramAccounts;
    if (body.xKeywords !== undefined) updateFields.xKeywords = body.xKeywords;
    if (body.instagramKeywords !== undefined) updateFields.instagramKeywords = body.instagramKeywords;
    if (body.flow !== undefined) {
      const flow = validateFlow(body.flow);
      if (flow === null) { res.status(400).json({ error: "invalid flow" }); return; }
      updateFields.flow = flow;
    }
    if (body.xFlow !== undefined) {
      const xFlow = body.xFlow === null ? null : validateFlow(body.xFlow);
      if (body.xFlow !== null && xFlow === null) { res.status(400).json({ error: "invalid X flow" }); return; }
      updateFields.xFlow = xFlow;
    }
    if (body.instagramFlow !== undefined) {
      const igFlow = body.instagramFlow === null ? null : validateFlow(body.instagramFlow);
      if (body.instagramFlow !== null && igFlow === null) { res.status(400).json({ error: "invalid Instagram flow" }); return; }
      updateFields.instagramFlow = igFlow;
    }
    if (body.goal !== undefined) updateFields.goal = body.goal.trim();
    if (body.commentCooldownMin !== undefined) updateFields.commentCooldownMin = body.commentCooldownMin || null;
    if (body.commentCooldownMax !== undefined) updateFields.commentCooldownMax = body.commentCooldownMax || null;
    if (body.sessionIntervalMin !== undefined) updateFields.sessionIntervalMin = body.sessionIntervalMin || null;
    if (body.sessionIntervalMax !== undefined) updateFields.sessionIntervalMax = body.sessionIntervalMax || null;
    if (body.xMaxCommentsPerWindow !== undefined) updateFields.xMaxCommentsPerWindow = body.xMaxCommentsPerWindow || null;
    if (body.xCommentWindowHours !== undefined) updateFields.xCommentWindowHours = body.xCommentWindowHours || null;
    if (body.igMaxCommentsPerWindow !== undefined) updateFields.igMaxCommentsPerWindow = body.igMaxCommentsPerWindow || null;
    if (body.igCommentWindowHours !== undefined) updateFields.igCommentWindowHours = body.igCommentWindowHours || null;
    if (body.xMinFollowersForSearch !== undefined) updateFields.xMinFollowersForSearch = body.xMinFollowersForSearch || null;
    if (body.igMinFollowersForSearch !== undefined) updateFields.igMinFollowersForSearch = body.igMinFollowersForSearch || null;
    if (body.xMaxPostAgeMinutes !== undefined) updateFields.xMaxPostAgeMinutes = body.xMaxPostAgeMinutes || null;

    // Create a new edit version if editName is provided (content changes, not just status toggle)
    const isContentChange = body.xAccounts !== undefined || body.instagramAccounts !== undefined ||
      body.xKeywords !== undefined || body.instagramKeywords !== undefined ||
      body.personaId !== undefined || body.xPersonaId !== undefined || body.instagramPersonaId !== undefined || body.goal !== undefined || body.flow !== undefined ||
      body.sessionIntervalMin !== undefined || body.sessionIntervalMax !== undefined;

    const pushOps: Record<string, unknown> = {};
    if (isContentChange && body.editName?.trim()) {
      const newEditId = new ObjectId().toHexString();
      pushOps.edits = { id: newEditId, name: body.editName.trim(), ts: new Date() };
      updateFields.currentEditId = newEditId;
    }

    const updateOp: Record<string, unknown> = { $set: updateFields };
    if (Object.keys(pushOps).length) updateOp.$push = pushOps;

    const result = await campaigns().updateOne(
      { _id: req.params.id, userId },
      updateOp,
    );
    if (result.matchedCount === 0) { res.status(404).json({ error: "not found" }); return; }
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// GET /api/campaigns/:id/stats?editIds=id1,id2 (optional filter)
campaignsRouter.get("/:id/stats", async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthRequest).userId;
    const campaignId = req.params.id;

    // Get campaign for edits list
    const camp = await campaigns().findOne({ _id: campaignId, userId });

    const editIdsParam = req.query.editIds as string | undefined;
    const editFilter = editIdsParam ? editIdsParam.split(",").filter(Boolean) : null;

    const query: Record<string, unknown> = { userId, campaignId };
    if (editFilter) {
      // Include comments with matching editId OR comments with no editId (pre-edit-tracking)
      query.$or = [{ editId: { $in: editFilter } }, ...(editFilter.includes("_base") ? [{ editId: { $exists: false } }] : [])];
    }

    const docs = await commentedPosts().find(query).sort({ commentedAt: -1 }).toArray();
    const total = docs.length;
    const bySource: Record<string, number> = {};
    const byPlatform: Record<string, number> = {};
    const byDay: Record<string, number> = {};

    for (const d of docs) {
      const src = d.source ?? "unknown";
      bySource[src] = (bySource[src] ?? 0) + 1;
      const plat = d.platform ?? "unknown";
      byPlatform[plat] = (byPlatform[plat] ?? 0) + 1;
      const day = d.commentedAt.toISOString().slice(0, 10);
      byDay[day] = (byDay[day] ?? 0) + 1;
    }

    // byDay engagement: per-platform stats per day
    const byDayEngagement: Record<string, { xComments: number; igComments: number; xViews: number; xLikes: number; xReplies: number; xReposts: number; igLikes: number; igReplies: number }> = {};

    // Fetch all engagement checks for this campaign (any status)
    const engDocs = await engagementChecks().find({ userId, campaignId }).toArray();
    const engPending = engDocs.filter(e => e.status === "pending").length;

    // Build per-postId map: postId → { "1h": result, "24h": result, "7d": result }
    type EngResult = { commentFound: boolean; commentLikes: number; commentReplies: number };
    const engByPostId = new Map<string, Record<string, EngResult | null>>();
    for (const e of engDocs) {
      if (!engByPostId.has(e.postId)) engByPostId.set(e.postId, {});
      engByPostId.get(e.postId)![e.checkType] = e.result ?? null;
    }

    // Join per-comment engagement + build recent list (all comments, not just 50)
    const comments = docs.map(d => {
      // _id = "{userId}:{platform}:{nativePostId}" — strip first two segments
      const nativePostId = d._id.split(":").slice(2).join(":");
      const eng = engByPostId.get(nativePostId) ?? {};
      return {
        postId: d._id,
        postUrl: d.postUrl ?? null,
        commentText: d.commentText ?? null,
        commentedAt: d.commentedAt,
        source: d.source ?? null,
        accountHandle: d.accountHandle ?? null,
        searchTerm: d.searchTerm ?? null,
        postAuthor: (d as Record<string, unknown>).postAuthor ?? null,
        platform: d.platform ?? null,
        mediaType: d.mediaType ?? "text",
        editId: d.editId ?? null,
        engagement: eng ?? {},
      };
    });

    // Aggregate totals per platform (best available check per comment: 7d > 24h > 1h)
    type PlatTotals = { comments: number; commentLikes: number; commentReposts: number; commentReplies: number; commentViews: number };
    const byPlatformTotals: Record<string, PlatTotals> = {};
    let totalCommentLikes = 0;
    for (const c of comments) {
      const plat = c.platform ?? "unknown";
      if (!byPlatformTotals[plat]) byPlatformTotals[plat] = { comments: 0, commentLikes: 0, commentReposts: 0, commentReplies: 0, commentViews: 0 };
      byPlatformTotals[plat].comments++;
      // Pick the best completed engagement check (last non-null result)
      const engValues = Object.values(c.engagement).filter((v): v is EngResult => v !== null && v.commentFound);
      const best = engValues.length ? engValues.reduce((a, b) => ((b as unknown as Record<string,number>)?.commentViews ?? 0) > ((a as unknown as Record<string,number>)?.commentViews ?? 0) ? b : a) : null;
      if (best) {
        byPlatformTotals[plat].commentLikes   += best.commentLikes;
        byPlatformTotals[plat].commentReposts += (best as unknown as Record<string,number>).commentReposts ?? 0;
        byPlatformTotals[plat].commentReplies += (best as unknown as Record<string,number>).commentReplies ?? 0;
        byPlatformTotals[plat].commentViews  += (best as unknown as Record<string,number>).commentViews  ?? 0;
        totalCommentLikes += best.commentLikes;
      }
    }

    // Interval averages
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

    // Aggregate engagement per day per platform
    for (const c of comments) {
      const day = c.commentedAt.toISOString().slice(0, 10);
      if (!byDayEngagement[day]) byDayEngagement[day] = { xComments: 0, igComments: 0, xViews: 0, xLikes: 0, xReplies: 0, xReposts: 0, igLikes: 0, igReplies: 0 };
      if (c.platform === "x") byDayEngagement[day].xComments++;
      else if (c.platform === "instagram") byDayEngagement[day].igComments++;
      const engValues = Object.values(c.engagement).filter((v): v is EngResult => v !== null && v.commentFound);
      const best = engValues.length ? engValues.reduce((a, b) => ((b as unknown as Record<string,number>)?.commentViews ?? 0) > ((a as unknown as Record<string,number>)?.commentViews ?? 0) ? b : a) : null;
      if (best) {
        const b = best as unknown as Record<string, number>;
        if (c.platform === "x") {
          byDayEngagement[day].xViews   += b.commentViews   ?? 0;
          byDayEngagement[day].xLikes   += best.commentLikes ?? 0;
          byDayEngagement[day].xReplies += best.commentReplies ?? 0;
          byDayEngagement[day].xReposts += b.commentReposts ?? 0;
        } else if (c.platform === "instagram") {
          byDayEngagement[day].igLikes   += best.commentLikes   ?? 0;
          byDayEngagement[day].igReplies += best.commentReplies ?? 0;
        }
      }
    }

    // Per-account and per-keyword ratings (views/cmt for X, likes/cmt for Instagram)
    type RatedEntry = { count: number; totalViews: number; totalLikes: number; rating: number; platform: string };
    const byAccount: Record<string, RatedEntry> = {};
    const byKeyword: Record<string, RatedEntry> = {};
    for (const c of comments) {
      const engValues = Object.values(c.engagement).filter((v): v is EngResult => v !== null && v.commentFound);
      const best = engValues.length ? engValues.reduce((a, b) => ((b as unknown as Record<string,number>)?.commentViews ?? 0) > ((a as unknown as Record<string,number>)?.commentViews ?? 0) ? b : a) : null;
      const views = (best as unknown as Record<string,number>)?.commentViews ?? 0;
      const likes = best?.commentLikes ?? 0;
      const plat = c.platform ?? "unknown";

      if (c.accountHandle) {
        if (!byAccount[c.accountHandle]) byAccount[c.accountHandle] = { count: 0, totalViews: 0, totalLikes: 0, rating: 0, platform: plat };
        byAccount[c.accountHandle].count++;
        byAccount[c.accountHandle].totalViews += views;
        byAccount[c.accountHandle].totalLikes += likes;
      }
      if (c.searchTerm) {
        if (!byKeyword[c.searchTerm]) byKeyword[c.searchTerm] = { count: 0, totalViews: 0, totalLikes: 0, rating: 0, platform: plat };
        byKeyword[c.searchTerm].count++;
        byKeyword[c.searchTerm].totalViews += views;
        byKeyword[c.searchTerm].totalLikes += likes;
      }
    }
    for (const d of Object.values(byAccount)) {
      d.rating = d.count > 0 ? Math.round((d.platform === "instagram" ? d.totalLikes : d.totalViews) / d.count * 10) / 10 : 0;
    }
    for (const d of Object.values(byKeyword)) {
      d.rating = d.count > 0 ? Math.round((d.platform === "instagram" ? d.totalLikes : d.totalViews) / d.count * 10) / 10 : 0;
    }

    // Spend from activity logs tagged with this campaignId
    const spendLogs = await activityLogs()
      .find({ userId, campaignId, "payload.totalCostUsd": { $exists: true } })
      .project({ "payload.totalCostUsd": 1, "payload.accountHandle": 1, "payload.postUrl": 1 })
      .toArray() as Array<{ payload?: { totalCostUsd?: number; accountHandle?: string; postUrl?: string } }>;
    const totalSpendUsd = parseFloat(spendLogs.reduce((s, l) => s + (l.payload?.totalCostUsd ?? 0), 0).toFixed(8));
    // Analysis spend from balance transactions
    const analysisTxns = await balanceTransactions()
      .find({ userId, campaignId, description: { $regex: /^Campaign analysis/ } })
      .toArray();
    const analysisSpendUsd = parseFloat(
      analysisTxns.reduce((s, t) => s + Math.abs(t.realCostUsd ?? 0), 0).toFixed(8)
    );

    // Follower growth per platform
    const fSnaps = await followerSnapshots().find({ userId, campaignId }).sort({ ts: 1 }).toArray();
    const followerGrowth: Record<string, { first: number; latest: number; growth: number; history: Array<{ count: number; date: string }> }> = {};
    for (const snap of fSnaps) {
      if (!followerGrowth[snap.platform]) {
        followerGrowth[snap.platform] = { first: snap.count, latest: snap.count, growth: 0, history: [] };
      }
      followerGrowth[snap.platform].latest = snap.count;
      followerGrowth[snap.platform].growth = snap.count - followerGrowth[snap.platform].first;
      followerGrowth[snap.platform].history.push({ count: snap.count, date: snap.ts.toISOString().slice(0, 10) });
    }

    res.json({ total, bySource, byAccount, byKeyword, byPlatform, byDay, byDayEngagement, totalCommentLikes, byPlatformTotals, engagement, engagementPending: engPending, totalSpendUsd, analysisSpendUsd, edits: camp?.edits ?? [], currentEditId: camp?.currentEditId ?? null, followerGrowth });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// GET /api/campaigns/:id/comments?sort=engagement&page=1&limit=20&platform=all&editIds=id1,id2
campaignsRouter.get("/:id/comments", async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthRequest).userId;
    const campaignId = req.params.id;
    const page = Math.max(1, Number(req.query.page ?? 1));
    const limit = Math.min(100, Math.max(1, Number(req.query.limit ?? 20)));
    const sort = (req.query.sort as string) ?? "engagement";
    const platformFilter = (req.query.platform as string) ?? "all";
    const editIdsParam = req.query.editIds as string | undefined;
    const editFilter = editIdsParam ? editIdsParam.split(",").filter(Boolean) : null;

    const query: Record<string, unknown> = { userId, campaignId };
    if (editFilter) {
      query.$or = [{ editId: { $in: editFilter } }, ...(editFilter.includes("_base") ? [{ editId: { $exists: false } }] : [])];
    }
    if (platformFilter && platformFilter !== "all") {
      query.platform = platformFilter;
    }

    // Determine sort order for DB
    const dbSort: Record<string, 1 | -1> = sort === "oldest" ? { commentedAt: 1 } : { commentedAt: -1 };

    const totalCount = await commentedPosts().countDocuments(query);
    const docs = await commentedPosts().find(query).sort(dbSort).toArray();

    // Fetch engagement for all docs
    const postIds = docs.map(d => d._id.split(":").slice(2).join(":"));
    const engDocs = postIds.length
      ? await engagementChecks().find({ userId, campaignId, postId: { $in: postIds } }).toArray()
      : [];
    type EngResult = { commentFound: boolean; commentLikes: number; commentReplies: number; commentViews?: number; commentReposts?: number };
    const engByPostId = new Map<string, Record<string, EngResult | null>>();
    for (const e of engDocs) {
      if (!engByPostId.has(e.postId)) engByPostId.set(e.postId, {});
      engByPostId.get(e.postId)![e.checkType] = e.result ?? null;
    }

    // Spend per post
    const spendLogs = await activityLogs()
      .find({ userId, campaignId, "payload.totalCostUsd": { $exists: true } })
      .project({ "payload.totalCostUsd": 1, "payload.postUrl": 1 })
      .toArray() as Array<{ payload?: { totalCostUsd?: number; postUrl?: string } }>;
    const spendByUrl = new Map<string, number>();
    for (const l of spendLogs) {
      const url = l.payload?.postUrl;
      if (url) spendByUrl.set(url, (spendByUrl.get(url) ?? 0) + (l.payload?.totalCostUsd ?? 0));
    }

    // Build comments with engagement
    let comments = docs.map(d => {
      const nativePostId = d._id.split(":").slice(2).join(":");
      const eng = engByPostId.get(nativePostId) ?? {};
      return {
        postId: d._id,
        postUrl: d.postUrl ?? null,
        commentText: d.commentText ?? null,
        commentedAt: d.commentedAt,
        source: d.source ?? null,
        accountHandle: d.accountHandle ?? null,
        searchTerm: d.searchTerm ?? null,
        postAuthor: (d as Record<string, unknown>).postAuthor ?? null,
        platform: d.platform ?? null,
        engagement: eng,
        spendUsd: d.postUrl ? parseFloat((spendByUrl.get(d.postUrl) ?? 0).toFixed(8)) : 0,
      };
    });

    // Sort by engagement metrics if needed (can't do in DB)
    if (sort === "engagement" || sort === "likes" || sort === "views") {
      const getBest = (c: typeof comments[0]) => {
        const vals = Object.values(c.engagement).filter((v): v is EngResult => v !== null && (v as EngResult).commentFound);
        return vals.length ? vals.reduce((a, b) => ((b as unknown as Record<string,number>)?.commentViews ?? 0) > ((a as unknown as Record<string,number>)?.commentViews ?? 0) ? b : a) : null;
      };
      comments.sort((a, b) => {
        const ba = getBest(a), bb = getBest(b);
        if (sort === "likes") return ((bb?.commentLikes ?? 0) - (ba?.commentLikes ?? 0));
        if (sort === "views") return (((bb as unknown as Record<string,number>)?.commentViews ?? 0) - ((ba as unknown as Record<string,number>)?.commentViews ?? 0));
        // engagement: views for X, likes for IG
        const va = ba ? (a.platform === "x" ? ((ba as unknown as Record<string,number>).commentViews ?? 0) : (ba.commentLikes ?? 0)) : 0;
        const vb = bb ? (b.platform === "x" ? ((bb as unknown as Record<string,number>).commentViews ?? 0) : (bb.commentLikes ?? 0)) : 0;
        return vb - va;
      });
    }

    // Paginate
    const paginated = comments.slice((page - 1) * limit, page * limit);
    res.json({ comments: paginated, total: totalCount, page, pages: Math.ceil(totalCount / limit) });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// POST /api/campaigns/:id/reset-engagement — delete all engagement checks and reschedule them
campaignsRouter.post("/:id/reset-engagement", async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthRequest).userId;
    const campaignId = String(req.params.id);

    const user = await users().findOne({ _id: userId });
    if (!user) { res.status(404).json({ error: "user not found" }); return; }

    // Delete all existing engagement checks for this campaign
    const deleted = await engagementChecks().deleteMany({ userId, campaignId });

    // Get all commented posts for this campaign and reschedule checks
    const docs = await commentedPosts().find({ userId, campaignId }).toArray();
    const intervals = user.engagementIntervals ?? [60, 1440, 10080];
    const fmt = (mins: number) => mins < 60 ? `${mins}m` : mins < 1440 ? `${Math.round(mins / 60)}h` : `${Math.round(mins / 1440)}d`;
    const now = Date.now();
    let scheduled = 0;

    for (const d of docs) {
      if (!d.postUrl || !d.commentText || !d.platform) continue;
      const nativePostId = d._id.split(":").slice(2).join(":");
      const extra = d as unknown as Record<string, unknown>;
      const commentTime = new Date(d.commentedAt).getTime();
      for (const mins of intervals) {
        const scheduledFor = new Date(commentTime + mins * 60 * 1000);
        // If the check time is in the past, schedule it now (immediately due)
        const effectiveTime = scheduledFor.getTime() < now ? new Date(now - 1000) : scheduledFor;
        await engagementChecks().insertOne({
          _id: new ObjectId().toHexString(),
          userId,
          campaignId,
          platform: d.platform,
          postId: nativePostId,
          postUrl: d.postUrl,
          ...(extra.commentUrl ? { commentUrl: String(extra.commentUrl) } : {}),
          commentText: d.commentText,
          checkType: fmt(mins),
          scheduledFor: effectiveTime,
          status: "pending" as const,
        });
        scheduled++;
      }
    }

    res.json({ ok: true, deleted: deleted.deletedCount, scheduled });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// DELETE /api/campaigns/:id
campaignsRouter.delete("/:id", async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthRequest).userId;
    const result = await campaigns().deleteOne({ _id: req.params.id, userId });
    if (result.deletedCount === 0) { res.status(404).json({ error: "not found" }); return; }
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// ── Campaign AI Analysis ────────────────────────────────────────────────────

interface AnalysisChanges {
  xAccounts?: {
    add?: Array<{ handle: string; instructions: string[]; reason?: string }>;
    remove?: Array<{ handle: string; reason?: string }>;
    updateInstructions?: Array<{ handle: string; instructions: string[]; reason?: string }>;
  };
  instagramAccounts?: {
    add?: Array<{ handle: string; instructions: string[]; reason?: string }>;
    remove?: Array<{ handle: string; reason?: string }>;
    updateInstructions?: Array<{ handle: string; instructions: string[]; reason?: string }>;
  };
  xKeywords?: {
    add?: Array<{ term: string; instructions: string[]; reason?: string }>;
    remove?: Array<{ term: string; reason?: string }>;
    updateInstructions?: Array<{ term: string; instructions: string[]; reason?: string }>;
  };
  instagramKeywords?: {
    add?: Array<{ term: string; instructions: string[]; reason?: string }>;
    remove?: Array<{ term: string; reason?: string }>;
    updateInstructions?: Array<{ term: string; instructions: string[]; reason?: string }>;
  };
  sessionInterval?: { min: number; max: number; reason?: string };
  commentCooldown?: { min: number; max: number; reason?: string };
  xFlow?: { steps: Array<{ type: string; count?: number; durationSecMin?: number; durationSecMax?: number }>; reason?: string };
  instagramFlow?: { steps: Array<{ type: string; count?: number; durationSecMin?: number; durationSecMax?: number }>; reason?: string };
  persona?: string;
  personaReason?: string;
  xPersona?: string;
  xPersonaReason?: string;
  instagramPersona?: string;
  instagramPersonaReason?: string;
}

interface AnalysisResponse {
  summary: string;
  insights: Array<{ label: string; detail: string; type: "positive" | "negative" | "suggestion" }>;
  changes: AnalysisChanges;
}

// Shared: build campaign data payload for analysis
async function buildAnalysisPayload(userId: string, camp: import("../db.js").CampaignDoc) {
  const userDoc = await users().findOne({ _id: userId });
  const xPid = camp.xPersonaId ?? camp.personaId;
  const igPid = camp.instagramPersonaId ?? camp.personaId;
  const [xPersonaDoc, igPersonaDoc] = await Promise.all([
    xPid ? personas().findOne({ _id: xPid, userId }) : null,
    igPid && igPid !== xPid ? personas().findOne({ _id: igPid, userId }) : null,
  ]);
  const xPersonaText = xPersonaDoc?.text ?? "";
  const igPersonaText = (igPid === xPid ? xPersonaDoc?.text : igPersonaDoc?.text) ?? "";
  const docs = await commentedPosts().find({ userId, campaignId: camp._id }).sort({ commentedAt: -1 }).toArray();
  const engDocs = await engagementChecks().find({ userId, campaignId: camp._id, status: "done" }).toArray();

  type EngResult = { commentFound: boolean; commentLikes: number; commentReplies: number };
  const engByPostId = new Map<string, Record<string, EngResult | null>>();
  for (const e of engDocs) {
    if (!engByPostId.has(e.postId)) engByPostId.set(e.postId, {});
    engByPostId.get(e.postId)![e.checkType] = e.result ?? null;
  }

  type AnalysisCommentSample = { text: string; views: number; likes: number; reposts: number; replies: number; postUrl: string; postAuthor?: string };
  type AnalysisStats = { count: number; totalViews: number; totalLikes: number; totalReplies: number; totalReposts: number; commentFoundRate: number; platform: string; rating: number; comments: AnalysisCommentSample[]; postAuthors?: string[] };
  const accountStats: Record<string, AnalysisStats> = {};
  const keywordStats: Record<string, AnalysisStats> = {};
  let totalEngChecks = 0;
  let totalEngFound = 0;

  for (const d of docs) {
    const nativePostId = d._id.split(":").slice(2).join(":");
    const eng = engByPostId.get(nativePostId) ?? {};
    const allChecks = Object.values(eng);
    const engValues = allChecks.filter((v): v is EngResult => v !== null && v.commentFound);
    const best = engValues.length ? engValues.reduce((a, b) => ((b as unknown as Record<string,number>)?.commentViews ?? 0) > ((a as unknown as Record<string,number>)?.commentViews ?? 0) ? b : a) : null;
    const views = (best as unknown as Record<string, number>)?.commentViews ?? 0;
    const likes = best?.commentLikes ?? 0;
    const replies = best?.commentReplies ?? 0;
    const reposts = (best as unknown as Record<string, number>)?.commentReposts ?? 0;
    const plat = d.platform ?? "unknown";
    const doneChecks = allChecks.filter(v => v !== null);
    totalEngChecks += doneChecks.length;
    totalEngFound += engValues.length;
    const postAuthor = (d as Record<string, unknown>).postAuthor as string | undefined;
    const cmtEntry: AnalysisCommentSample = { text: d.commentText ?? "", views, likes, reposts, replies, postUrl: d.postUrl ?? "", ...(postAuthor ? { postAuthor } : {}) };

    const initStats = (): AnalysisStats => ({ count: 0, totalViews: 0, totalLikes: 0, totalReplies: 0, totalReposts: 0, commentFoundRate: 0, platform: plat, rating: 0, comments: [] });

    if (d.accountHandle) {
      const aKey = `${plat}:${d.accountHandle}`;
      if (!accountStats[aKey]) accountStats[aKey] = initStats();
      const s = accountStats[aKey];
      s.count++; s.totalViews += views; s.totalLikes += likes; s.totalReplies += replies; s.totalReposts += reposts;
      if (s.comments.length < 5) s.comments.push(cmtEntry);
    }
    if (d.searchTerm) {
      const kKey = `${plat}:${d.searchTerm}`;
      if (!keywordStats[kKey]) keywordStats[kKey] = initStats();
      const s = keywordStats[kKey];
      s.count++; s.totalViews += views; s.totalLikes += likes; s.totalReplies += replies; s.totalReposts += reposts;
      if (s.comments.length < 5) s.comments.push(cmtEntry);
      // Track unique post authors found via this keyword
      if (postAuthor) {
        if (!s.postAuthors) s.postAuthors = [];
        if (!s.postAuthors.includes(postAuthor)) s.postAuthors.push(postAuthor);
      }
    }
  }
  for (const s of Object.values(accountStats)) {
    s.rating = s.count > 0 ? Math.round((s.platform === "instagram" ? s.totalLikes : s.totalViews) / s.count * 10) / 10 : 0;
  }
  for (const s of Object.values(keywordStats)) {
    s.rating = s.count > 0 ? Math.round((s.platform === "instagram" ? s.totalLikes : s.totalViews) / s.count * 10) / 10 : 0;
  }

  const xAcctInstructions: Record<string, string[]> = {};
  for (const a of userDoc?.xAccounts ?? []) xAcctInstructions[a.handle] = a.instructions ?? [];
  const igAcctInstructions: Record<string, string[]> = {};
  for (const a of userDoc?.instagramAccounts ?? []) igAcctInstructions[a.handle] = a.instructions ?? [];
  const xKwInstructions: Record<string, string[]> = {};
  for (const k of userDoc?.xKeywords ?? []) xKwInstructions[k.term] = k.instructions ?? [];
  const igKwInstructions: Record<string, string[]> = {};
  for (const k of userDoc?.instagramKeywords ?? []) igKwInstructions[k.term] = k.instructions ?? [];

  const xDocs = docs.filter(d => d.platform === "x");
  const igDocs = docs.filter(d => d.platform === "instagram");

  return {
    campaign: {
      name: camp.name,
      goal: camp.goal ?? "(no goal set)",
      xComments: xDocs.length,
      instagramComments: igDocs.length,
      commentsPerDay: (() => {
        const perDay: Record<string, { x: number; instagram: number }> = {};
        // Fill all days from first to last comment (including zero-activity days)
        if (docs.length) {
          const first = new Date(docs[docs.length - 1].commentedAt);
          const last = new Date(docs[0].commentedAt);
          for (let d = new Date(first); d <= last; d.setDate(d.getDate() + 1)) {
            perDay[d.toISOString().slice(0, 10)] = { x: 0, instagram: 0 };
          }
          const today = new Date().toISOString().slice(0, 10);
          if (!perDay[today]) perDay[today] = { x: 0, instagram: 0 };
        }
        for (const d of docs) {
          const day = d.commentedAt.toISOString().slice(0, 10);
          if (!perDay[day]) perDay[day] = { x: 0, instagram: 0 };
          if (d.platform === "x") perDay[day].x++;
          else if (d.platform === "instagram") perDay[day].instagram++;
        }
        return perDay;
      })(),
      startedAt: docs.length ? docs[docs.length - 1].commentedAt.toISOString().slice(0, 10) : null,
      lastCommentAt: docs.length ? docs[0].commentedAt.toISOString().slice(0, 10) : null,
      sessionInterval: camp.sessionIntervalMin ? { min: camp.sessionIntervalMin, max: camp.sessionIntervalMax } : "global default",
      commentCooldown: userDoc?.flowSettings?.scrollBetweenCommentsSec ?? { min: 180, max: 360 },
      defaultFlow: camp.flow,
      xFlow: camp.xFlow ?? "uses default flow (but account steps are skipped — X accounts use notification monitor)",
      instagramFlow: camp.instagramFlow ?? "uses default flow",
      xPersona: xPersonaText || "(none)",
      instagramPersona: igPersonaText || "(none)",
      editHistory: (camp.edits ?? []).map(e => ({ name: e.name, date: e.ts instanceof Date ? e.ts.toISOString().slice(0, 10) : String(e.ts).slice(0, 10) })),
    },
    platformTotals: (() => {
      const sum = (plat: string) => {
        const all = [...Object.values(accountStats), ...Object.values(keywordStats)].filter(s => s.platform === plat);
        return { totalViews: all.reduce((a, s) => a + s.totalViews, 0), totalLikes: all.reduce((a, s) => a + s.totalLikes, 0), totalReplies: all.reduce((a, s) => a + s.totalReplies, 0), totalReposts: all.reduce((a, s) => a + s.totalReposts, 0) };
      };
      return {
        x: { comments: xDocs.length, fromAccounts: xDocs.filter(d => d.source === "account").length, fromKeywords: xDocs.filter(d => d.source === "search").length, ...sum("x") },
        instagram: { comments: igDocs.length, fromAccounts: igDocs.filter(d => d.source === "account").length, fromKeywords: igDocs.filter(d => d.source === "search").length, ...sum("instagram") },
      };
    })(),
    xAccounts: camp.xAccounts.map(h => ({
      handle: h,
      instructions: xAcctInstructions[h] ?? xAcctInstructions[h.replace(/^@/, "")] ?? [],
      stats: accountStats[`x:${h}`] ?? accountStats[`x:${h.replace(/^@/, "")}`] ?? "no comments yet — account is configured but hasn't been used",
    })),
    instagramAccounts: camp.instagramAccounts.map(h => ({
      handle: h,
      instructions: igAcctInstructions[h] ?? igAcctInstructions[h.replace(/^@/, "")] ?? [],
      stats: accountStats[`instagram:${h}`] ?? accountStats[`instagram:${h.replace(/^@/, "")}`] ?? "no comments yet — account is configured but hasn't been used",
    })),
    xKeywords: camp.xKeywords.map(t => ({
      term: t,
      instructions: xKwInstructions[t] ?? [],
      stats: keywordStats[`x:${t}`] ?? "no comments yet — keyword is configured but hasn't been used",
    })),
    instagramKeywords: camp.instagramKeywords.map(t => ({
      term: t,
      instructions: igKwInstructions[t] ?? [],
      stats: keywordStats[`instagram:${t}`] ?? "no comments yet — keyword is configured but hasn't been used",
    })),
    // Top performing comments per platform — ranked by engagement
    topComments: (() => {
      const allComments = docs.map(d => {
        const nativePostId = d._id.split(":").slice(2).join(":");
        const eng = engByPostId.get(nativePostId) ?? {};
        const engValues = Object.values(eng).filter((v): v is EngResult => v !== null && v.commentFound);
        const best = engValues.length ? engValues.reduce((a, b) => ((b as unknown as Record<string,number>)?.commentViews ?? 0) > ((a as unknown as Record<string,number>)?.commentViews ?? 0) ? b : a) : null;
        return {
          text: d.commentText ?? "",
          platform: d.platform ?? "unknown",
          source: d.source ?? "unknown",
          accountHandle: d.accountHandle,
          searchTerm: d.searchTerm,
          postAuthor: (d as Record<string, unknown>).postAuthor as string | undefined,
          views: (best as unknown as Record<string, number>)?.commentViews ?? 0,
          likes: best?.commentLikes ?? 0,
          replies: (best as unknown as Record<string, number>)?.commentReplies ?? 0,
        };
      }).filter(c => c.views > 0 || c.likes > 0);

      const xTop = allComments.filter(c => c.platform === "x").sort((a, b) => b.views - a.views).slice(0, 20);
      const igTop = allComments.filter(c => c.platform === "instagram").sort((a, b) => b.likes - a.likes).slice(0, 20);
      const xWorst = allComments.filter(c => c.platform === "x" && c.views > 0).sort((a, b) => a.views - b.views).slice(0, 20);
      const igWorst = allComments.filter(c => c.platform === "instagram" && c.likes > 0).sort((a, b) => a.likes - b.likes).slice(0, 20);
      return { xBest: xTop, instagramBest: igTop, xWorst, instagramWorst: igWorst };
    })(),
    trendingContext: null as unknown,
  };
}

// Shared: call AI provider
async function callCampaignAI(
  userDoc: import("../db.js").UserDoc,
  system: string, user: string, maxTokens: number = 4096,
  label: string = "campaign-ai",
  campaignId?: string,
  onProgress?: (pct: number) => void,
): Promise<{ text: string; cost: number }> {
  // Use dedicated analysis key (Claude Opus) if available, then user's key, then env default
  const analysisKey = userDoc.analysisApiKey ?? process.env.DEFAULT_ANTHROPIC_API_KEY ?? "";
  const useAnalysisProvider = Boolean(analysisKey);
  const ANALYSIS_MODEL = "claude-opus-4-6";

  const provider = useAnalysisProvider ? "anthropic" : (userDoc.aiProvider ?? process.env.DEFAULT_AI_PROVIDER as "xai" ?? "xai");
  const apiKey = useAnalysisProvider ? analysisKey : (userDoc.aiApiKey ?? process.env.DEFAULT_XAI_API_KEY ?? "");
  const model = useAnalysisProvider ? ANALYSIS_MODEL : (userDoc.aiModel ?? process.env.DEFAULT_AI_MODEL ?? (provider === "xai" ? "grok-4-1-fast-reasoning" : provider === "anthropic" ? "claude-sonnet-4-6" : "gpt-4o-mini"));

  const pricingDocs = await modelPricing().find().toArray();
  const PRICING: Record<string, { input: number; output: number }> = {};
  for (const d of pricingDocs) PRICING[d._id] = { input: d.inputPer1M, output: d.outputPer1M };

  let text = "";
  let cost = 0;

  if (provider === "anthropic") {
    const client = new Anthropic({ apiKey });
    const stream = client.messages.stream({ model, max_tokens: maxTokens, system, messages: [{ role: "user", content: user }] });
    if (onProgress) {
      let tokensSoFar = 0;
      stream.on("text", (chunk) => {
        tokensSoFar += Math.ceil(chunk.length / 4); // rough token estimate
        const pct = Math.min(99, Math.round((tokensSoFar / (maxTokens * 0.7)) * 100)); // assume ~70% usage
        onProgress(pct);
      });
    }
    const resp = await stream.finalMessage();
    text = resp.content.filter(b => b.type === "text").map(b => b.text).join("");
    const p = PRICING[model];
    if (p) cost = (resp.usage.input_tokens / 1e6) * p.input + (resp.usage.output_tokens / 1e6) * p.output;
  } else if (provider === "openai" || provider === "xai") {
    const client = new OpenAI({ apiKey, ...(provider === "xai" ? { baseURL: "https://api.x.ai/v1" } : {}) });
    const resp = await client.chat.completions.create({ model, max_tokens: maxTokens, messages: [{ role: "system", content: system }, { role: "user", content: user }] });
    text = resp.choices[0]?.message?.content ?? "";
    const p = PRICING[model];
    if (p && resp.usage) cost = (resp.usage.prompt_tokens / 1e6) * p.input + (resp.usage.completion_tokens / 1e6) * p.output;
  } else if (provider === "gemini") {
    const genAI = new GoogleGenerativeAI(userDoc.geminiApiKey ?? apiKey ?? "");
    const m = genAI.getGenerativeModel({ model });
    const resp = await m.generateContent({ contents: [{ role: "user", parts: [{ text: `${system}\n\n${user}` }] }] });
    text = resp.response.text();
    const p = PRICING[model];
    const u = resp.response.usageMetadata;
    if (p && u) cost = ((u.promptTokenCount ?? 0) / 1e6) * p.input + ((u.candidatesTokenCount ?? 0) / 1e6) * p.output;
  }

  // Log to activity logs (admin-only visibility)
  try {
    const userId = userDoc._id;
    await activityLogs().insertOne({
      _id: new ObjectId().toHexString(),
      userId,
      ts: new Date(),
      level: "info",
      platform: "system",
      context: "campaign-ai",
      message: `[campaign-ai] ${label}`,
      ...(campaignId ? { campaignId } : {}),
      payload: {
        label,
        provider,
        model,
        maxTokens,
        systemPrompt: system,
        userPrompt: user,
        response: text,
        costUsd: parseFloat(cost.toFixed(8)),
        responseLength: text.length,
      },
    });
  } catch { /* non-critical */ }

  return { text, cost };
}

// POST /api/campaigns/:id/analyze-step1 — ask AI what trends to research
campaignsRouter.post("/:id/analyze-step1", async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthRequest).userId;
    const camp = await campaigns().findOne({ _id: req.params.id, userId });
    if (!camp) { res.status(404).json({ error: "not found" }); return; }

    const userDoc = await users().findOne({ _id: userId });
    if (!userDoc) { res.status(404).json({ error: "user not found" }); return; }
  if (!userDoc.aiApiKey && !process.env.DEFAULT_XAI_API_KEY) { res.status(422).json({ error: "No AI API key configured" }); return; }
    if ((userDoc.balance ?? 0) <= 0) { res.status(402).json({ error: "Insufficient balance" }); return; }

    const { platforms } = req.body as { platforms?: string };
    const analyzeX = platforms !== "instagram";
    const analyzeIG = platforms !== "x";

    const payload = await buildAnalysisPayload(userId, camp);

    const platformScope = platforms === "x" ? "X (Twitter) ONLY" : platforms === "instagram" ? "Instagram ONLY" : "both X (Twitter) and Instagram";
    const system = `You are helping research trending topics for a social media campaign focused on ${platformScope}. Choose which data sources to query.

Return ONLY valid JSON (no markdown, no code fences):
{
  "sources": ["googleTrends", "reddit", "coinGecko", "hackerNews"],
  "googleTrendsKeywords": ["keyword1", "keyword2"],
  "redditSubreddits": ["subreddit1", "subreddit2"]
}

Available sources — pick ONLY the ones relevant:

CONFIGURABLE (you provide search params):
- "googleTrends" — trending searches filtered by YOUR keywords. Provide googleTrendsKeywords.
- "reddit" — hot posts from YOUR chosen subreddits. Provide redditSubreddits.

AUTOMATIC (no config needed, just include in sources array):
- "coinGecko" — returns currently trending crypto coins/tokens
- "hackerNews" — returns top 10 Hacker News stories
- "github" — returns trending repositories by stars this week
- "devTo" — returns top dev articles today
- "defiLlama" — returns DeFi protocols with biggest 24h TVL changes
- "dexScreener" — returns trending DEX token profiles
- "productHunt" — returns today's top product launches
- "lobsters" — returns top dev/tech articles

Niche guidelines:
- Crypto → coinGecko, defiLlama, dexScreener, reddit, googleTrends
- Dev/tech → hackerNews, github, devTo, lobsters, reddit
- Product/startup → productHunt, hackerNews, reddit, googleTrends
- General → googleTrends, reddit

Rules:
- Pick 3-6 sources most relevant to the campaign's niche
- googleTrendsKeywords: 3-5 niche-specific keywords (REQUIRED if "googleTrends" in sources)
- redditSubreddits: 3-5 specific subreddit names without r/ (REQUIRED if "reddit" in sources)
- Be specific — "cryptocurrency" is too broad, "defi" or "solana" is better`;

    const user = `Campaign data:\n${JSON.stringify({
      name: payload.campaign.name,
      goal: payload.campaign.goal,
      ...(analyzeX ? { xPersona: payload.campaign.xPersona ?? "(none)" } : {}),
      ...(analyzeIG ? { instagramPersona: payload.campaign.instagramPersona ?? "(none)" } : {}),
      ...(analyzeX ? { xAccounts: payload.xAccounts.map((a: { handle: string }) => a.handle) } : {}),
      ...(analyzeIG ? { instagramAccounts: payload.instagramAccounts.map((a: { handle: string }) => a.handle) } : {}),
      ...(analyzeX ? { xKeywords: payload.xKeywords.map((k: { term: string }) => k.term) } : {}),
      ...(analyzeIG ? { instagramKeywords: payload.instagramKeywords.map((k: { term: string }) => k.term) } : {}),
    }, null, 2)}`;

    const result = await callCampaignAI(userDoc, system, user, 4096, "analyze-step1-research", camp._id);

    // Debit cost
    if (result.cost > 0) {
      const markup = userDoc.creditMarkup ?? 20;
      const debit = parseFloat((result.cost * markup).toFixed(8));
      await users().updateOne({ _id: userId }, { $inc: { balance: -debit } });
      await balanceTransactions().insertOne({
        _id: new ObjectId().toHexString(), userId, type: "debit",
        amount: -debit, realCostUsd: parseFloat(result.cost.toFixed(8)),
        description: `Campaign analysis step 1 (${userDoc.aiModel ?? "default"})`,
        campaignId: camp._id, ts: new Date(),
      });
      const updated = await users().findOne({ _id: userId }, { projection: { balance: 1 } });
      broadcast("balance-updated", userId, { balance: updated?.balance ?? 0 });
    }

    let parsed: { sources?: string[]; googleTrendsKeywords?: string[]; redditSubreddits?: string[] } = {};
    try {
      parsed = extractJSON(result.text);
    } catch { /* use defaults */ }

    res.json({
      sources: parsed.sources ?? [],
      googleKeywords: parsed.googleTrendsKeywords ?? [],
      redditSubs: parsed.redditSubreddits ?? [],
      costUsd: parseFloat(result.cost.toFixed(8)),
    });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// POST /api/campaigns/:id/analyze-step2 — full analysis with trends
// Returns immediately, broadcasts result via WebSocket
campaignsRouter.post("/:id/analyze-step2", async (req: Request, res: Response) => {
  const userId = (req as AuthRequest).userId;
  const camp = await campaigns().findOne({ _id: req.params.id, userId });
  if (!camp) { res.status(404).json({ error: "not found" }); return; }

  const userDoc = await users().findOne({ _id: userId });
  if (!userDoc) { res.status(404).json({ error: "user not found" }); return; }
  if (!userDoc.aiApiKey && !process.env.DEFAULT_XAI_API_KEY) { res.status(422).json({ error: "No AI API key configured" }); return; }
  if ((userDoc.balance ?? 0) <= 0) { res.status(402).json({ error: "Insufficient balance" }); return; }

  // Return immediately — work happens in background, result sent via WS
  res.json({ accepted: true });

  // Run async in background
  (async () => {
  try {

    const { googleKeywords, redditSubs, sources, platforms } = req.body as { googleKeywords?: string[]; redditSubs?: string[]; sources?: string[]; platforms?: string };

    // Fetch trends based on step1's AI-chosen queries and sources
    const trendingData = await fetchTrendingContext(googleKeywords ?? [], redditSubs ?? [], sources ?? []);

    // Inject X scraped trending if available
    try {
      const xTrendSnap = await trendingSnapshots().findOne({ userId }, { sort: { scrapedAt: -1 } });
      if (xTrendSnap?.trends?.length) {
        const ageMs = Date.now() - new Date(xTrendSnap.scrapedAt).getTime();
        if (ageMs < 24 * 60 * 60 * 1000) {
          (trendingData as unknown as Record<string, unknown>).xTrending = xTrendSnap.trends;
        }
      }
    } catch { /* non-critical */ }

    // Log fetched trends
    try {
      await activityLogs().insertOne({
        _id: new ObjectId().toHexString(), userId, ts: new Date(), level: "info",
        platform: "system", context: "campaign-ai",
        message: `[campaign-ai] analyze-trends-fetched`,
        campaignId: camp._id,
        payload: { label: "analyze-trends-fetched", trendingData },
      });
    } catch { /* non-critical */ }

    // Build campaign payload and inject trends
    const analyzeX = platforms !== "instagram";
    const analyzeIG = platforms !== "x";
    const dataPayload = await buildAnalysisPayload(userId, camp);
    dataPayload.trendingContext = trendingData;

    // Filter payload to only include selected platform(s)
    if (!analyzeX) {
      delete (dataPayload as Record<string, unknown>).xAccounts;
      delete (dataPayload as Record<string, unknown>).xKeywords;
      delete (dataPayload.campaign as Record<string, unknown>).xComments;
      delete (dataPayload.campaign as Record<string, unknown>).xPersona;
      delete (dataPayload.campaign as Record<string, unknown>).xFlow;
      delete (dataPayload.platformTotals as Record<string, unknown>).x;
      if (dataPayload.topComments) {
        (dataPayload.topComments as Record<string, unknown>).xBest = [];
        (dataPayload.topComments as Record<string, unknown>).xWorst = [];
      }
    }
    if (!analyzeIG) {
      delete (dataPayload as Record<string, unknown>).instagramAccounts;
      delete (dataPayload as Record<string, unknown>).instagramKeywords;
      delete (dataPayload.campaign as Record<string, unknown>).instagramComments;
      delete (dataPayload.campaign as Record<string, unknown>).instagramPersona;
      delete (dataPayload.campaign as Record<string, unknown>).instagramFlow;
      delete (dataPayload.platformTotals as Record<string, unknown>).instagram;
      if (dataPayload.topComments) {
        (dataPayload.topComments as Record<string, unknown>).instagramBest = [];
        (dataPayload.topComments as Record<string, unknown>).instagramWorst = [];
      }
    }

    const platformScope = platforms === "x" ? "X (Twitter) ONLY" : platforms === "instagram" ? "Instagram ONLY" : "both X (Twitter) and Instagram";
    const systemPrompt = `<role>You are an expert social media growth strategist analyzing a reply-guy campaign.</role>

<platform_scope>You are analyzing ${platformScope}. ONLY provide recommendations for the selected platform(s). Do NOT suggest accounts, keywords, persona changes, or flow changes for platforms outside the scope.</platform_scope>

<context>
This bot automatically comments on X (Twitter) and Instagram posts from tracked accounts and keyword searches to build visibility, engagement, and followers.

The campaign has SEPARATE PERSONAS for X and Instagram. Each platform has its own voice/tone. When suggesting persona changes, update each platform's persona independently.

The comments are generated by ${userDoc?.aiProvider ?? process.env.DEFAULT_AI_PROVIDER ?? "xai"} ${userDoc?.aiModel ?? "grok-4-1-fast-reasoning"}. When suggesting instruction or persona changes, write them as effective prompts for that specific model:
${userDoc?.aiProvider === "xai" ? "- The executing model is Grok (xAI) — naturally casual and edgy. Instructions should lean into that rather than fight it. Direct rules and examples work best." : ""}${userDoc?.aiProvider === "anthropic" ? "- The executing model is Claude (Anthropic) — follows instructions precisely. Be specific about do's and don'ts with examples." : ""}${userDoc?.aiProvider === "openai" ? "- The executing model is GPT (OpenAI) — benefits from explicit style markers and example outputs." : ""}${userDoc?.aiProvider === "gemini" ? "- The executing model is Gemini (Google) — responds well to structured rules and heavy use of examples." : ""}
</context>

<system_architecture>
<sessions>
- The bot runs in a SINGLE BROWSER per platform, looping: flow → idle → flow → idle.
- X and Instagram run their own independent loops IN PARALLEL.
- During flow: executes mentions, keyword search, scroll steps.
- During idle: doom scrolls the home feed, monitors notifications, runs engagement checks.
- sessionInterval controls the total cycle time (flow + idle) in minutes.
</sessions>

<x_accounts>
- X accounts are monitored via the NOTIFICATION BADGE during both flow scrolls and idle mode.
- The bot checks the notification bell every ~5 seconds while scrolling.
- When a tracked account posts, the bot replies within ~90 seconds — huge early-mover advantage.
- X accounts are NOT in the flow steps. They are handled via notifications.
</x_accounts>

<instagram_accounts>
- Instagram accounts are visited during sessions via "account" flow steps.
- The bot visits each tracked account's profile, finds their latest post, and comments.
- Timing depends on session interval — less immediate than X.
</instagram_accounts>

<keywords>
- Both platforms search keywords during sessions and comment on matching posts.
- Each keyword search finds ~25 recent posts, picks one we haven't commented on yet.
</keywords>

<rate_limits>
- Each platform has its own comment rate limit: max N comments per M hours.
- xMaxCommentsPerWindow / xCommentWindowHours — rate limit for X.
- igMaxCommentsPerWindow / igCommentWindowHours — rate limit for Instagram.
- ALL comment actions count: mentions, account comments, keyword comments, notification replies.
- When the limit is reached, the bot continues doom scrolling and engagement checks but stops posting.
</rate_limits>

<flow>
- Each platform has its own flow — the ordered list of steps per session.
- "mentions" (count: N) — reply to N recent mentions. Use ONCE at the start.
- "account" (count: N) — visit N tracked accounts and comment on their latest post. INSTAGRAM ONLY — X accounts use notification monitor instead.
- "keyword" (count: N) — search N different keywords, comment on one post per keyword = N comments.
- "scroll" (durationSecMin/Max) — scroll feed between actions to look natural.
- Each step type appears AT MOST ONCE. No time limit — steps don't compete.
- Higher counts = more comments per session = more volume but more detection risk.
- xFlow should NEVER include "account" steps.
</flow>

<session_interval>
- 30–60 min = aggressive (high volume, higher ban risk)
- 45–90 min = balanced (recommended)
- 60–120 min = conservative (safer, lower volume)
</session_interval>

<comment_cooldown>
- After each comment, the bot scrolls the home feed for a random duration before the next comment.
- commentCooldown is min/max in SECONDS. Current campaign value is in the data.
- 120–240 = aggressive, 180–360 = balanced, 300–600 = conservative.
- Does NOT apply to X notification monitor comments.
</comment_cooldown>

<engagement_metrics>
- X: the key metric is VIEWS (impressions) per comment. Higher = better targeting. Early comments on popular accounts get 10-50x more views than late comments on quiet accounts.
- Instagram: the key metric is LIKES per comment. Higher = better resonance with the audience.
- Both: REPLIES to our comments indicate conversation, which algorithms boost.
</engagement_metrics>
</system_architecture>

<platform_algorithm_knowledge>
<x_algorithm>
- X's algorithm heavily favors EARLY replies. The first 5-10 replies on a post get 10-100x more impressions than replies posted later.
- Our notification monitor gives us a ~90 second advantage — we're often among the first commenters. This is why X account engagement is usually much higher than keyword engagement.
- Replies that get likes, replies, or reposts get pushed higher in the thread.
- Questions and controversial takes tend to get more engagement than agreements.
- Thread positioning matters more than content quality for raw impression count.
</x_algorithm>

<instagram_algorithm>
- Instagram prioritizes comments from accounts that regularly interact with the poster.
- Longer, substantive comments tend to get more likes than short ones.
- Comments posted within the first hour of a post get more visibility.
- The comment section is less competitive than X — quality matters more than speed.
- Emoji-only or generic comments ("fire 🔥") get buried.
</instagram_algorithm>
</platform_algorithm_knowledge>

<comment_quality_guide>
<high_performing_patterns>
- Asking a specific question about the post content
- Adding new information or a contrarian perspective
- Making a witty observation that extends the post's point
- Referencing something specific from the post (shows you actually read it)
- Short, punchy takes that provoke replies
</high_performing_patterns>

<low_performing_patterns>
- Generic praise ("great post!", "this is amazing")
- Repeating what the post already said
- Being too promotional or self-referential
- Long, rambling comments that don't have a clear point
- Comments that could apply to any post (not specific to the content)
- Overly formal or LinkedIn-style language
</low_performing_patterns>
</comment_quality_guide>

<instructions>
The data includes "topComments" with the best AND worst performing comments for each platform (ranked by views for X, likes for Instagram). Study these carefully — they reveal what ACTUALLY works vs what doesn't.

First, think through your analysis step by step inside <reasoning> tags. Consider:
1. TOP COMMENTS ANALYSIS: Read the top-performing comments carefully. What do they have in common? What tone, length, structure, and style patterns lead to high engagement? Note specific examples.
2. WORST COMMENTS ANALYSIS: Read the worst-performing comments. What went wrong? Are they too generic, too long, wrong tone, wrong topic? Note specific patterns to avoid.
3. PERSONA LEARNING: Based on the top vs worst comments, how should each platform's persona be adjusted? The persona should AMPLIFY what works and ELIMINATE what doesn't. Be specific — reference actual comment examples.
4. ACCOUNTS: For each account, check its engagement data. Which have high views/likes per comment? Which have 0? Why?
5. KEYWORDS: Same analysis. Which keywords produce engaging comments? Which find irrelevant posts?
6. PERSONA FIT: Compare the persona instructions to the actual comments being generated. Is the AI following them? Are the high-performing comments following the persona, or succeeding DESPITE it?
7. TRENDING OPPORTUNITIES: What does the trending data suggest? Any new accounts or keywords we should add?
8. TIMING & FLOW: Is the session interval appropriate? Is the comment cooldown too aggressive or too conservative?
9. EDIT HISTORY: If recent changes were made, do they have enough data to evaluate (need 1-2 days minimum)?
10. COST EFFICIENCY: Are we spending money on accounts/keywords that produce zero engagement? Those should be removed.

Then output your final analysis as a JSON object.

Your response format MUST be:
<reasoning>
Your step-by-step thinking here...
</reasoning>

Then the JSON object (no code fences, no markdown):
</instructions>

<output_schema>
{
  "summary": "2-3 sentence overview referencing specific numbers",
  "insights": [
    { "label": "short title", "detail": "1-2 sentences with specific data", "type": "positive|negative|suggestion" }
  ],
  "changes": {
${analyzeX ? `    "xAccounts": {
      "add": [{ "handle": "handle", "instructions": ["line1"], "reason": "why" }],
      "remove": [{ "handle": "handle", "reason": "why" }],
      "updateInstructions": [{ "handle": "handle", "instructions": ["new full instructions"], "reason": "what was wrong and why this is better" }]
    },
    "xKeywords": {
      "add": [{ "term": "keyword", "instructions": ["line1"], "reason": "why" }],
      "remove": [{ "term": "keyword", "reason": "why" }],
      "updateInstructions": [{ "term": "keyword", "instructions": ["new"], "reason": "why" }]
    },
    "xFlow": { "steps": [{"type":"mentions","count":5},{"type":"scroll","durationSecMin":60,"durationSecMax":120},{"type":"keyword","count":3},{"type":"scroll","durationSecMin":60,"durationSecMax":120}], "reason": "why" },
    "xPersona": "full updated X persona text or null to keep current",
    "xPersonaReason": "why the X persona should change or null",` : ""}
${analyzeIG ? `    "instagramAccounts": { "add": [], "remove": [], "updateInstructions": [] },
    "instagramKeywords": { "add": [], "remove": [], "updateInstructions": [] },
    "instagramFlow": { "steps": [{"type":"mentions","count":3},{"type":"scroll","durationSecMin":60,"durationSecMax":120},{"type":"account","count":2},{"type":"scroll","durationSecMin":60,"durationSecMax":120},{"type":"keyword","count":2},{"type":"scroll","durationSecMin":60,"durationSecMax":120}], "reason": "why" },
    "instagramPersona": "full updated Instagram persona text or null to keep current",
    "instagramPersonaReason": "why the Instagram persona should change or null",` : ""}
    "sessionInterval": { "min": 45, "max": 90, "reason": "why" },
    "commentCooldown": { "min": 180, "max": 360, "reason": "why" }
  }
}

NOTE: sessionInterval and commentCooldown are OPTIONAL — only include them if you want to CHANGE the current values. The current values are in the campaign data. If they are working fine, OMIT them.
</output_schema>

<rules>
- ONLY include sections in changes that actually have modifications. Omit empty arrays.
- When updating instructions, provide the FULL new instruction set, not a diff.
- When updating personas, provide the COMPLETE new persona text. X and Instagram have SEPARATE personas — update each independently.
- Every insight must reference specific data (account names, numbers, comment examples).
- Every reason must be in plain english, no jargon, explain like talking to the campaign owner.
- Removals only remove from this campaign — items stay in global settings.
- X flow should NEVER include "account" steps.
- NEVER use a step type more than once in a flow.
- NEVER suggest reducing counts to "save time" — there is no time limit.
- If something is working well, say so and don't change it.
- Consider the edit history — if a recent change hasn't had enough time to show results (1-2 days), note that.
- Use trending data to suggest NEW accounts/keywords only if clearly relevant to the campaign niche.

ACCOUNT QUALITY RULES (for new account suggestions):
- ONLY suggest accounts you are ABSOLUTELY CERTAIN exist RIGHT NOW with the EXACT handle.
- For X: must tweet MULTIPLE TIMES PER DAY and have 500K+ followers. We need constant new posts for our notification monitor. Accounts that post once a day or less are useless.
- For Instagram: must have 1M+ followers and get 200+ comments per post. Our comment needs a big comment section to be seen.
- DO NOT suggest obscure, niche, or mid-tier accounts. Only household names in the niche.
- If you cant think of an account that meets these criteria, dont suggest any. Empty is better than bad suggestions.

KEYWORD-TO-ACCOUNT PROMOTION:
- Keyword stats include a "postAuthors" array — these are the actual accounts whose posts were found and commented on via that keyword search.
- Sample comments include "postAuthor" showing whose post each comment was on, along with views/likes/replies.
- If a comment on a specific account's post got high engagement (views on X, likes on IG), suggest adding that account for DIRECT tracking — even if it only appeared once. High engagement = valuable account.
- Direct tracking via notification monitor (X) or account flow (IG) is more reliable than hoping keyword search finds their posts again.

REMOVING UNDERPERFORMING ACCOUNTS:
- Look at the engagement data. If an account has 0 views/likes after 3+ comments, recommend removing it.
- If an account's comments consistently get less engagement than the campaign average, flag it.
- Explain WHY its underperforming — is it the account choice, the instructions, or the comment style?

INSTRUCTION QUALITY:
- Look at the sample comments for each account/keyword. Are they following the instructions? Are the instructions producing good engagement?
- If comments are too generic, the instructions need to be more specific. Suggest concrete improvements.
- Good instructions reference the specific account's content style: "When @elonmusk tweets about AI, counter with a specific technical point" not "engage thoughtfully."

PERSONA EVOLUTION (CRITICAL):
- When writing or updating any persona, these STYLE RULES are mandatory:
  - NEVER use double dashes -- or em dashes — in any comment. Use ... for pauses.
  - NEVER use semicolons.
  - Apostrophes in contractions are optional (dont, cant, wont all fine).
  - Short punchy sentences, not long comma-heavy ones.
  - Example comments in the persona MUST follow these rules too.
- Study the topComments data. The best-performing comments are PROOF of what works on each platform.
- When suggesting persona changes, include ACTUAL high-performing comment examples from the data as new example comments in the persona.
- If the top X comments are short and punchy but the persona says "write thoughtful paragraphs", fix the persona to match what actually works.
- If the top IG comments use a specific tone (e.g. supportive, questioning, contrarian), the persona should lean into that tone.
- X persona and IG persona should evolve INDEPENDENTLY based on each platform's top performers.
- Include at least 3 real top-performing comments as examples in any updated persona — these are battle-tested.
- Also note patterns from the WORST comments and add explicit "NEVER do this" rules to the persona.
</rules>`;

    const userPrompt = `<campaign_data>\n${JSON.stringify(dataPayload, null, 2)}\n</campaign_data>`;

    const result = await callCampaignAI(userDoc, systemPrompt, userPrompt, 32000, "analyze-step2-analysis", camp._id, (pct) => {
      broadcast("campaign-ai-progress", userId, { step: "analyze", pct });
    });

    // Debit cost
    if (result.cost > 0) {
      const markup = userDoc.creditMarkup ?? 20;
      const debit = parseFloat((result.cost * markup).toFixed(8));
      await users().updateOne({ _id: userId }, { $inc: { balance: -debit } });
      await balanceTransactions().insertOne({
        _id: new ObjectId().toHexString(), userId, type: "debit",
        amount: -debit, realCostUsd: parseFloat(result.cost.toFixed(8)),
        description: `Campaign analysis step 2 (${userDoc.aiModel ?? "default"})`,
        campaignId: camp._id, ts: new Date(),
      });
      const updated = await users().findOne({ _id: userId }, { projection: { balance: 1 } });
      broadcast("balance-updated", userId, { balance: updated?.balance ?? 0 });
    }

    // Parse JSON response
    let analysis: AnalysisResponse;
    try {
      analysis = extractJSON<AnalysisResponse>(result.text);
    } catch {
      broadcast("campaign-ai-error", userId, { error: "AI returned invalid JSON", raw: result.text?.slice(0, 2000) });
      return;
    }

    broadcast("campaign-ai-result", userId, {
      type: "analyze",
      analysis,
      costUsd: parseFloat(result.cost.toFixed(8)),
      trendsFound: {
        google: trendingData.googleTrends.length,
        reddit: trendingData.redditHot.length,
        coingecko: trendingData.coinGeckoTrending.length,
        hackernews: trendingData.hackerNewsTop.length,
        github: trendingData.githubTrending.length,
        devto: trendingData.devToTop.length,
        defillama: trendingData.defiLlamaTop.length,
        dexscreener: trendingData.dexScreenerTrending.length,
        producthunt: trendingData.productHunt.length,
        lobsters: trendingData.lobsters.length,
      },
    });
  } catch (err) {
    broadcast("campaign-ai-error", userId, { error: String((err as Error)?.message ?? err) });
  }
  })();
});

// POST /api/campaigns/:id/implement — apply AI-suggested changes
// changes are pre-filtered by the client (user picks which ones to apply via checkboxes)
campaignsRouter.post("/:id/implement", async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthRequest).userId;
    const { changes, createNew, newName, editName } = req.body as {
      changes: AnalysisChanges;
      createNew?: boolean;
      editName?: string;
      newName?: string;
    };

    const camp = await campaigns().findOne({ _id: req.params.id, userId });
    if (!camp) { res.status(404).json({ error: "not found" }); return; }

    const userDoc = await users().findOne({ _id: userId });
    if (!userDoc) { res.status(404).json({ error: "user not found" }); return; }

    // ── Global config changes: adds + instruction updates (NOT removals) ──
    const globalUpdate: Record<string, unknown> = {};

    function addToGlobalAccounts(
      list: Array<{ handle: string; enabled: boolean; instructions: string[] }>,
      ch: NonNullable<AnalysisChanges["xAccounts"]>,
    ): Array<{ handle: string; enabled: boolean; instructions: string[] }> {
      const result = [...list];
      if (ch.add?.length) {
        for (const a of ch.add) {
          const h = a.handle.replace(/^@/, "");
          if (!result.some(x => x.handle.replace(/^@/, "").toLowerCase() === h.toLowerCase())) {
            result.push({ handle: h, enabled: true, instructions: a.instructions });
          }
        }
      }
      if (ch.updateInstructions?.length) {
        for (const u of ch.updateInstructions) {
          const idx = result.findIndex(a => a.handle.replace(/^@/, "").toLowerCase() === u.handle.replace(/^@/, "").toLowerCase());
          if (idx >= 0) result[idx] = { ...result[idx], instructions: u.instructions };
        }
      }
      return result;
    }

    function addToGlobalKeywords(
      list: Array<{ term: string; enabled: boolean; instructions?: string[] }>,
      ch: NonNullable<AnalysisChanges["xKeywords"]>,
    ): Array<{ term: string; enabled: boolean; instructions?: string[] }> {
      const result = [...list];
      if (ch.add?.length) {
        for (const k of ch.add) {
          if (!result.some(x => x.term.toLowerCase() === k.term.toLowerCase())) {
            result.push({ term: k.term, enabled: true, instructions: k.instructions });
          }
        }
      }
      if (ch.updateInstructions?.length) {
        for (const u of ch.updateInstructions) {
          const idx = result.findIndex(k => k.term.toLowerCase() === u.term.toLowerCase());
          if (idx >= 0) result[idx] = { ...result[idx], instructions: u.instructions };
        }
      }
      return result;
    }

    if (changes.xAccounts) globalUpdate.xAccounts = addToGlobalAccounts(userDoc.xAccounts ?? [], changes.xAccounts);
    if (changes.instagramAccounts) globalUpdate.instagramAccounts = addToGlobalAccounts(userDoc.instagramAccounts ?? [], changes.instagramAccounts);
    if (changes.xKeywords) globalUpdate.xKeywords = addToGlobalKeywords(userDoc.xKeywords ?? [], changes.xKeywords);
    if (changes.instagramKeywords) globalUpdate.instagramKeywords = addToGlobalKeywords(userDoc.instagramKeywords ?? [], changes.instagramKeywords);

    if (Object.keys(globalUpdate).length) {
      await users().updateOne({ _id: userId }, { $set: globalUpdate });
    }

    // ── Campaign selection changes: add + remove ──
    const buildList = (current: string[], ch: { add?: Array<{ handle?: string; term?: string }>; remove?: Array<{ handle?: string; term?: string }> } | undefined, isAccount: boolean) => {
      let list = [...current];
      if (ch?.add?.length) {
        for (const entry of ch.add) {
          const val = isAccount ? (entry as { handle: string }).handle.replace(/^@/, "") : (entry as { term: string }).term;
          const lower = val.toLowerCase();
          if (!list.some(x => (isAccount ? x.replace(/^@/, "") : x).toLowerCase() === lower)) list.push(val);
        }
      }
      if (ch?.remove?.length) {
        const removeSet = new Set(ch.remove.map((v: { handle?: string; term?: string }) => {
          const val = isAccount ? (v.handle ?? "") : (v.term ?? "");
          return (isAccount ? val.replace(/^@/, "") : val).toLowerCase();
        }));
        list = list.filter(v => !removeSet.has((isAccount ? v.replace(/^@/, "") : v).toLowerCase()));
      }
      return list;
    };

    const finalXAccounts = buildList(camp.xAccounts, changes.xAccounts, true);
    const finalIgAccounts = buildList(camp.instagramAccounts, changes.instagramAccounts, true);
    const finalXKeywords = buildList(camp.xKeywords, changes.xKeywords, false);
    const finalIgKeywords = buildList(camp.instagramKeywords, changes.instagramKeywords, false);

    // Handle per-platform persona updates
    let xPersonaId = camp.xPersonaId ?? camp.personaId;
    let instagramPersonaId = camp.instagramPersonaId ?? camp.personaId;
    if (changes.xPersona && changes.xPersona !== "null") {
      const newId = new ObjectId().toHexString();
      await personas().insertOne({
        _id: newId, userId,
        name: `${camp.name} — X Persona (AI)`,
        text: changes.xPersona,
        createdAt: new Date(),
      });
      xPersonaId = newId;
    }
    if (changes.instagramPersona && changes.instagramPersona !== "null") {
      const newId = new ObjectId().toHexString();
      await personas().insertOne({
        _id: newId, userId,
        name: `${camp.name} — IG Persona (AI)`,
        text: changes.instagramPersona,
        createdAt: new Date(),
      });
      instagramPersonaId = newId;
    }
    // Legacy single persona fallback for backwards compat
    const personaId = xPersonaId ?? instagramPersonaId ?? camp.personaId;

    const campUpdate = {
      xAccounts: finalXAccounts,
      instagramAccounts: finalIgAccounts,
      xKeywords: finalXKeywords,
      instagramKeywords: finalIgKeywords,
      ...(changes.sessionInterval ? { sessionIntervalMin: changes.sessionInterval.min, sessionIntervalMax: changes.sessionInterval.max } : {}),
      ...(changes.commentCooldown ? { commentCooldownMin: changes.commentCooldown.min, commentCooldownMax: changes.commentCooldown.max } : {}),
      ...(changes.xFlow?.steps ? { xFlow: changes.xFlow.steps as import("../db.js").FlowStep[] } : {}),
      ...(changes.instagramFlow?.steps ? { instagramFlow: changes.instagramFlow.steps as import("../db.js").FlowStep[] } : {}),
      personaId,
      xPersonaId,
      instagramPersonaId,
      updatedAt: new Date(),
    };

    if (createNew) {
      const newId = new ObjectId().toHexString();
      const baseEditId = new ObjectId().toHexString();
      await campaigns().insertOne({
        _id: newId,
        userId,
        name: newName ?? `${camp.name} (improved)`,
        status: "draft",
        ...campUpdate,
        flow: camp.flow,
        edits: [{ id: baseEditId, name: "Base", ts: new Date() }],
        currentEditId: baseEditId,
        createdAt: new Date(),
      });
      res.json({ ok: true, campaignId: newId, isNew: true });
    } else {
      // Create a new edit version
      const newEditId = new ObjectId().toHexString();
      const eName = editName?.trim() || `AI Edit ${(camp.edits?.length ?? 0)}`;
      await campaigns().updateOne({ _id: camp._id, userId }, {
        $set: { ...campUpdate, currentEditId: newEditId },
        $push: { edits: { id: newEditId, name: eName, ts: new Date() } as never },
      });
      res.json({ ok: true, campaignId: camp._id, isNew: false });
    }
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

