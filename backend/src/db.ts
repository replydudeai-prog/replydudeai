import { MongoClient, type Db, type Collection } from "mongodb";

// ── Document shapes ───────────────────────────────────────────────────────────

export interface WalletChallengeDoc {
  _id: string;              // sessionId
  challenge: string;        // message to sign
  status: "pending" | "completed" | "expired";
  chain?: "evm" | "solana";
  walletAddress?: string;
  token?: string;
  userId?: string;
  createdAt: Date;
  expiresAt: Date;
}

export interface UserDoc {
  _id: string;          // username or wallet-derived id
  passwordHash?: string;  // optional — wallet-only users don't have one
  wallets?: Array<{ address: string; chain: "evm" | "solana" }>;
  isAdmin?: boolean;
  createdAt: Date;
  aiApiKey?: string;
  geminiApiKey?: string;
  /** Anthropic API key used for campaign analysis and AI campaign creation (Claude Opus) */
  analysisApiKey?: string;
  expiresAt?: Date;
  aiProvider?: "anthropic" | "openai" | "gemini" | "xai";
  aiModel?: string;
  aiTemperature?: number;
  aiMaxOutputTokens?: number;
  maxCommentsPerAccountPerDay?: number;
  commentIntervalMin?: number;
  commentIntervalMax?: number;
  headlessMode?: boolean;
  platforms?: { x: boolean; instagram: boolean };
  xHandle?: string;
  instagramHandle?: string;
  xSearchEnabled?: boolean;
  instagramSearchEnabled?: boolean;
  xAccounts?: Array<{ handle: string; enabled: boolean; instructions: string[] }>;
  instagramAccounts?: Array<{ handle: string; enabled: boolean; instructions: string[] }>;
  xKeywords?: Array<{ term: string; enabled: boolean; instructions?: string[] }>;
  instagramKeywords?: Array<{ term: string; enabled: boolean; instructions?: string[] }>;
  flowSettings?: {
    mentionsCount: number;
    scrollAfterMentionsSec: { min: number; max: number };
    scrollAfterAccountSec: { min: number; max: number };
    scrollAfterKeywordSec: { min: number; max: number };
    scrollWaitPerPostMs: { min: number; max: number };
    scrollBetweenCommentsSec?: { min: number; max: number };
  };
  xAccountCycle?: string[];
  instagramAccountCycle?: string[];
  xKeywordCycle?: string[];
  instagramKeywordCycle?: string[];
  errorsSeenAt?: Date;
  showLiveLogsInClient?: boolean;
  debugEnabled?: boolean;
  persona?: string;
  runOnServer?: boolean;
  serverBotStatus?: "idle" | "running" | "error" | "scheduled";
  serverBotPlatform?: "x" | "instagram";
  serverBotStartedAt?: Date;
  serverBotPid?: number;
  serverBotLastError?: string;
  serverBotToken?: string;
  serverBotNextRunAt?: Date;
  serverBotRecoveredAt?: Date;
  loginExpiredPlatforms?: string[];
  /** How often to scrape X trending (hours). 0 = disabled. */
  trendingRefreshHours?: number;
  /** X handles verified as followed + bell notification on */
  verifiedFollowBell?: string[];
  /** Custom engagement check intervals in minutes. Defaults: [60, 1440, 10080] (1h, 24h, 7d) */
  engagementIntervals?: [number, number, number];
  /** User-dollar balance. Debited at markup rate after each AI call. */
  balance?: number;
  /** Markup multiplier applied to real API cost before debiting user balance. Default 2. */
  creditMarkup?: number;
}

export interface AccountStateDoc {
  _id: string;          // "{userId}:{platform}:{handle}"
  userId: string;
  lastCommentedPostId: string | null;
  commentsToday: { date: string | null; count: number };
}

export interface CommentedPostDoc {
  _id: string;          // "{userId}:{platform}:{postId}"
  userId: string;
  commentedAt: Date;
  postUrl?: string;     // URL of the post we commented on
  commentText?: string; // The text we posted as a comment
  source?: "account" | "search" | "mention"; // What triggered this comment
  accountHandle?: string;        // Tracked account handle (when source="account")
  searchTerm?: string;           // Keyword (when source="search")
  postAuthor?: string;           // @handle of the person whose post we commented on
  platform?: string;             // "x" | "instagram"
  mediaType?: "text" | "image" | "video"; // type of post media
  campaignId?: string;           // Campaign that was active when this comment was made
  editId?: string;               // Campaign edit version when this comment was made
}

export interface RepliedToDoc {
  _id: string;          // "{userId}:{platform}:{replyId}"
  userId: string;
  repliedAt: Date;
}

export interface MediaDescriptionCacheDoc {
  _id: string;          // postUrl (stable across runs)
  description: string;
  cachedAt: Date;
}

export interface ErrorLogDoc {
  _id: string;          // ObjectId as string
  userId: string;
  platform: string;
  context: string;      // "reply" | "search" | "account" | "ai"
  message: string;
  stack?: string;
  url?: string;
  screenshotBase64?: string;
  occurredAt: Date;
}

export interface TemplateDoc {
  _id: string;           // template name e.g. "Blockchain"
  description?: string;
  xAccounts: Array<{ handle: string; instructions: string[] }>;
  instagramAccounts: Array<{ handle: string; instructions: string[] }>;
  keywords: Array<{ term: string; instructions: string[] }>;
}

export interface ModelPricingDoc {
  _id: string;                    // model name e.g. "claude-opus-4-6"
  provider: string;               // "anthropic" | "openai" | "gemini" | "xai"
  inputPer1M: number;             // USD per 1M input tokens
  outputPer1M: number;            // USD per 1M output tokens
  defaultTemperature?: number;    // recommended default temperature
  defaultMaxOutputTokens?: number; // recommended default max output tokens
}

export interface ActivityLogDoc {
  _id: string;          // ObjectId as string
  userId: string;
  ts: Date;
  level: "info" | "warn" | "error";
  platform: string;     // "x" | "instagram" | "system"
  context: string;      // "session" | "mentions" | "account" | "search" | "scroll" | "auth" | "ai"
  message: string;
  payload?: unknown;    // structured data attached to log entries (AI payloads, etc.)
  campaignId?: string;  // optional — which campaign was running when this was logged
}

export interface PersonaDoc {
  _id: string;          // ObjectId as string
  userId: string;
  name: string;
  text: string;         // the persona prompt / instructions
  createdAt: Date;
}

export type FlowStepType = "scroll" | "account" | "keyword" | "mentions";

export interface FlowStep {
  type: FlowStepType;
  /** For "scroll": min scroll duration in seconds */
  durationSecMin?: number;
  /** For "scroll": max scroll duration in seconds */
  durationSecMax?: number;
  /** For "account" | "keyword" | "mentions": how many to process */
  count?: number;
}

export interface EngagementCheckDoc {
  _id: string;             // ObjectId as string
  userId: string;
  campaignId?: string;
  platform: string;        // "x" | "instagram"
  postId: string;          // native post ID
  postUrl: string;
  commentUrl?: string;     // direct URL to our reply tweet (if captured at post time)
  commentText: string;     // the comment we posted (used to find it in thread)
  checkType: string;
  scheduledFor: Date;
  status: "pending" | "done" | "failed";
  checkedAt?: Date;
  result?: {
    commentFound: boolean;
    commentLikes: number;
    commentReposts: number;
    commentReplies: number;
    commentViews: number;
  };
}

export interface TrendingSnapshotDoc {
  _id: string;
  userId: string;
  trends: Array<{ term: string; position: number }>;
  scrapedAt: Date;
}

export interface FollowerSnapshotDoc {
  _id: string;
  userId: string;
  campaignId: string;
  platform: "x" | "instagram";
  count: number;
  ts: Date;
}

export interface BalanceTransactionDoc {
  _id: string;
  userId: string;
  type: "credit" | "debit";
  amount: number;          // user-dollars, positive = credit, negative = debit
  realCostUsd?: number;    // actual API cost (debits only)
  description: string;
  campaignId?: string;
  solanaSignature?: string; // Solana tx signature (for on-chain payments)
  solanaPayer?: string;     // Solana wallet that paid
  paymentMethod?: string;   // "usdt" | "sol" (for on-chain payments)
  paymentNumber?: number;   // On-chain payment counter
  ts: Date;
}

export interface CampaignDoc {
  _id: string;          // ObjectId as string
  userId: string;
  name: string;
  status: "active" | "paused" | "draft";
  personaId: string;    // legacy single persona (fallback)
  /** Per-platform persona overrides */
  xPersonaId?: string;
  instagramPersonaId?: string;
  /** Global account handles selected for this campaign (x platform) */
  xAccounts: string[];
  /** Global account handles selected for this campaign (instagram platform) */
  instagramAccounts: string[];
  /** Global keyword terms selected for this campaign (x platform) */
  xKeywords: string[];
  /** Global keyword terms selected for this campaign (instagram platform) */
  instagramKeywords: string[];
  /** Free-text goal/objective of this campaign */
  goal?: string;
  /** Ordered flow steps; no two consecutive steps may share the same type */
  flow: FlowStep[];
  /** Per-platform flow overrides (if set, used instead of `flow` for that platform) */
  xFlow?: FlowStep[];
  instagramFlow?: FlowStep[];
  /** Cooldown between comments in seconds (min-max range). Overrides global setting. */
  commentCooldownMin?: number;
  commentCooldownMax?: number;
  /** Min minutes to wait between sessions. 0 or undefined = use global timing setting. */
  sessionIntervalMin?: number;
  /** Max minutes to wait between sessions. 0 or undefined = use sessionIntervalMin or global. */
  sessionIntervalMax?: number;
  /** Edit version history — tracks each save with a name */
  edits?: Array<{ id: string; name: string; ts: Date }>;
  /** Currently active edit version ID */
  currentEditId?: string;
  createdAt: Date;
  updatedAt: Date;
}

// ── Singleton ─────────────────────────────────────────────────────────────────

let db: Db | null = null;

function getDb(): Db {
  if (!db) throw new Error("DB not connected — call connectDb() first");
  return db;
}

export async function connectDb(mongoUrl: string): Promise<void> {
  const client = new MongoClient(mongoUrl);
  await client.connect();
  db = client.db("reply_guy");

  // Indexes
  await getDb().collection("account_states").createIndex({ userId: 1 });
  await getDb().collection("commented_posts").createIndex({ userId: 1, commentedAt: 1 });
  await getDb().collection("commented_posts").createIndex({ userId: 1, campaignId: 1, commentedAt: -1 });
  await getDb().collection("replied_to").createIndex({ userId: 1, repliedAt: 1 });
  await getDb().collection("activity_logs").createIndex({ userId: 1, ts: -1 });
  await getDb().collection("personas").createIndex({ userId: 1 });
  await getDb().collection("campaigns").createIndex({ userId: 1, status: 1 });
  await getDb().collection("engagement_checks").createIndex({ userId: 1, status: 1, scheduledFor: 1 });
  await getDb().collection("engagement_checks").createIndex({ userId: 1, campaignId: 1 });
  await getDb().collection("balance_transactions").createIndex({ userId: 1, ts: -1 });
  await getDb().collection("balance_transactions").createIndex({ solanaSignature: 1 }, { sparse: true });
  await getDb().collection("follower_snapshots").createIndex({ userId: 1, campaignId: 1, platform: 1, ts: -1 });
  await getDb().collection("wallet_challenges").createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  await getDb().collection("users").createIndex({ "wallets.address": 1 }, { sparse: true });

  console.log("[db] Connected to MongoDB");
}

export const users              = (): Collection<UserDoc>                  => getDb().collection<UserDoc>("users");
export const accountStates      = (): Collection<AccountStateDoc>          => getDb().collection<AccountStateDoc>("account_states");
export const commentedPosts     = (): Collection<CommentedPostDoc>         => getDb().collection<CommentedPostDoc>("commented_posts");
export const repliedTo          = (): Collection<RepliedToDoc>             => getDb().collection<RepliedToDoc>("replied_to");
export const mediaDescriptions  = (): Collection<MediaDescriptionCacheDoc> => getDb().collection<MediaDescriptionCacheDoc>("media_descriptions");
export const errorLogs          = (): Collection<ErrorLogDoc>              => getDb().collection<ErrorLogDoc>("error_logs");
export const activityLogs       = (): Collection<ActivityLogDoc>            => getDb().collection<ActivityLogDoc>("activity_logs");
export const modelPricing       = (): Collection<ModelPricingDoc>           => getDb().collection<ModelPricingDoc>("model_pricing");
export const templates          = (): Collection<TemplateDoc>               => getDb().collection<TemplateDoc>("templates");
export const personas           = (): Collection<PersonaDoc>               => getDb().collection<PersonaDoc>("personas");
export const campaigns          = (): Collection<CampaignDoc>              => getDb().collection<CampaignDoc>("campaigns");
export const engagementChecks        = (): Collection<EngagementCheckDoc>        => getDb().collection<EngagementCheckDoc>("engagement_checks");
export const balanceTransactions     = (): Collection<BalanceTransactionDoc>     => getDb().collection<BalanceTransactionDoc>("balance_transactions");
export const followerSnapshots      = (): Collection<FollowerSnapshotDoc>      => getDb().collection<FollowerSnapshotDoc>("follower_snapshots");
export const trendingSnapshots      = (): Collection<TrendingSnapshotDoc>      => getDb().collection<TrendingSnapshotDoc>("trending_snapshots");
export const walletChallenges      = (): Collection<WalletChallengeDoc>      => getDb().collection<WalletChallengeDoc>("wallet_challenges");
export const kvStore               = (): Collection<{ _id: string; value: string; updatedAt: Date }> => getDb().collection("kv_store");
