// HTTP client — all DB work happens in the backend server.
// Call configureStateClient() once at session startup before using any other export.

let _backendUrl = "";
let _token = "";

export function configureStateClient(backendUrl: string, token: string): void {
  _backendUrl = backendUrl.replace(/\/$/, "");
  _token = token;
}

async function apiGet(path: string): Promise<Record<string, unknown>> {
  const res = await fetch(`${_backendUrl}${path}`, {
    headers: { Authorization: `Bearer ${_token}` },
  });
  if (!res.ok) throw new Error(`[state] GET ${path} → ${res.status}: ${await res.text()}`);
  return res.json() as Promise<Record<string, unknown>>;
}

async function apiPost(path: string, body: unknown): Promise<void> {
  const res = await fetch(`${_backendUrl}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${_token}` },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`[state] POST ${path} → ${res.status}: ${await res.text()}`);
}

// handle = "{platform}:{accountHandle}", e.g. "x:elonmusk"
export async function canCommentToday(handle: string): Promise<boolean> {
  const data = await apiGet(`/api/state/can-comment?handle=${encodeURIComponent(handle)}`);
  return Boolean(data.canComment);
}

export async function recordComment(handle: string, postId: string): Promise<void> {
  await apiPost("/api/state/record-comment", { handle, postId });
}

// postId = "{platform}:{nativePostId}", e.g. "x:1234567890"
export async function hasCommentedGlobal(postId: string): Promise<boolean> {
  const data = await apiGet(`/api/state/has-commented?postId=${encodeURIComponent(postId)}`);
  return Boolean(data.hasCommented);
}

export async function recordCommentGlobal(
  postId: string,
  postUrl?: string,
  commentText?: string,
  source?: "account" | "search" | "mention",
  accountHandle?: string,
  searchTerm?: string,
  platform?: string,
  mediaType?: "text" | "image" | "video",
  campaignId?: string,
  commentUrl?: string,
  postAuthor?: string,
): Promise<void> {
  await apiPost("/api/state/record-commented", { postId, postUrl, commentText, source, accountHandle, searchTerm, platform, mediaType, campaignId, commentUrl, postAuthor });
}

export async function recordFollowerSnapshot(campaignId: string, platform: "x" | "instagram", count: number): Promise<void> {
  await apiPost("/api/state/follower-snapshot", { campaignId, platform, count });
}

export async function getWatchList(platform: string, sinceHours = 24): Promise<{ postId: string; postUrl: string }[]> {
  const res = await fetch(`${_backendUrl}/api/state/watch-list?platform=${encodeURIComponent(platform)}&sinceHours=${sinceHours}`, {
    headers: { Authorization: `Bearer ${_token}` },
  });
  if (!res.ok) throw new Error(`[state] watch-list → ${res.status}: ${await res.text()}`);
  const data = await res.json() as { posts: { postId: string; postUrl: string }[] };
  return data.posts;
}

export interface CommentContext {
  postUrl: string | null;
  source?: "account" | "search";
  accountHandle?: string;
  searchTerm?: string;
}

// Returns stored context for a comment we posted with the given text.
export async function findCommentContext(platform: string, commentText: string): Promise<CommentContext> {
  try {
    const data = await apiGet(`/api/state/find-comment-source?platform=${encodeURIComponent(platform)}&commentText=${encodeURIComponent(commentText)}`);
    return {
      postUrl: (data.postUrl as string) ?? null,
      source: (data.source as "account" | "search") ?? undefined,
      accountHandle: (data.accountHandle as string) ?? undefined,
      searchTerm: (data.searchTerm as string) ?? undefined,
    };
  } catch {
    return { postUrl: null };
  }
}

export async function hasReplied(platform: string, replyId: string): Promise<boolean> {
  const data = await apiGet(`/api/state/has-replied?platform=${encodeURIComponent(platform)}&replyId=${encodeURIComponent(replyId)}`);
  return Boolean(data.hasReplied);
}

export async function recordReplied(platform: string, replyId: string): Promise<void> {
  await apiPost("/api/state/record-replied", { platform, replyId });
}

export interface GenerateAiCommentOptions {
  accountHandle: string;
  accountInstructions?: string[];
  postText: string;
  postUrl: string;
  platform?: "instagram" | "x";
  /** Pre-downloaded media bytes — skips server-side URL fetch and yt-dlp entirely */
  mediaData?: { base64: string; contentType: string };
  /** Override the user's stored persona for this request (used by campaigns) */
  persona?: string;
  campaignId?: string;
}

export async function logError(platform: string, context: string, message: string, url?: string, stack?: string, screenshotBase64?: string): Promise<void> {
  try {
    await apiPost("/api/state/errors", { platform, context, message, url, stack, screenshotBase64 });
  } catch {
    // best-effort — don't let error logging crash the session
  }
}

export async function writeLog(platform: string, context: string, level: "info" | "warn" | "error", message: string, payload?: unknown): Promise<void> {
  try {
    await apiPost("/api/state/logs", { platform, context, level, message, payload });
  } catch {
    // best-effort — don't let logging crash the session
  }
}

export interface FlowSettings {
  mentionsCount: number;
  scrollAfterMentionsSec: { min: number; max: number };
  scrollAfterAccountSec: { min: number; max: number };
  scrollAfterKeywordSec: { min: number; max: number };
  scrollWaitPerPostMs: { min: number; max: number };
  /** Scroll home feed for this duration after each individual comment (seconds). Prevents rapid-fire commenting. */
  scrollBetweenCommentsSec?: { min: number; max: number };
}

export type FlowStepType = "scroll" | "account" | "keyword" | "mentions";
export interface FlowStep {
  type: FlowStepType;
  durationSecMin?: number;
  durationSecMax?: number;
  count?: number;
}

export interface AccountEntry { handle: string; enabled: boolean; instructions: string[]; }
export interface KeywordEntry { term: string; enabled: boolean; instructions?: string[]; }

export interface Persona {
  _id: string;
  name: string;
  text: string;
}

export interface ActiveCampaign {
  _id: string;
  name: string;
  status: "active" | "paused" | "draft";
  personaId: string;
  personaText: string;
  xPersonaId?: string;
  instagramPersonaId?: string;
  xPersonaText?: string;
  instagramPersonaText?: string;
  xAccountsEnriched: AccountEntry[];
  instagramAccountsEnriched: AccountEntry[];
  xKeywordsEnriched: KeywordEntry[];
  instagramKeywordsEnriched: KeywordEntry[];
  flow: FlowStep[];
  sessionIntervalMin?: number;
  sessionIntervalMax?: number;
}

export interface AppConfig {
  platforms: { x: boolean; instagram: boolean };
  xHandle: string;
  instagramHandle: string;
  xSearchEnabled: boolean;
  instagramSearchEnabled: boolean;
  headlessMode: boolean;
  xAccounts: AccountEntry[];
  instagramAccounts: AccountEntry[];
  xKeywords: KeywordEntry[];
  instagramKeywords: KeywordEntry[];
  flowSettings: FlowSettings;
  runOnServer: boolean;
  serverBotStatus: "idle" | "running" | "error";
  serverBotPlatform: "x" | "instagram" | null;
  serverBotStartedAt: string | null;
}

// ── Personas ──────────────────────────────────────────────────────────────────

export async function fetchPersonas(): Promise<Persona[]> {
  const data = await apiGet("/api/personas");
  return data as unknown as Persona[];
}

export async function createPersona(name: string, text: string): Promise<string> {
  const res = await fetch(`${_backendUrl}/api/personas`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${_token}` },
    body: JSON.stringify({ name, text }),
  });
  if (!res.ok) throw new Error(`[personas] POST → ${res.status}: ${await res.text()}`);
  const data = await res.json() as { _id: string };
  return data._id;
}

export async function updatePersona(id: string, name: string, text: string): Promise<void> {
  const res = await fetch(`${_backendUrl}/api/personas/${encodeURIComponent(id)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${_token}` },
    body: JSON.stringify({ name, text }),
  });
  if (!res.ok) throw new Error(`[personas] PUT → ${res.status}: ${await res.text()}`);
}

export async function deletePersona(id: string): Promise<void> {
  const res = await fetch(`${_backendUrl}/api/personas/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${_token}` },
  });
  if (!res.ok) throw new Error(`[personas] DELETE → ${res.status}: ${await res.text()}`);
}

// ── Campaigns ─────────────────────────────────────────────────────────────────

export async function fetchCampaigns(): Promise<ActiveCampaign[]> {
  const data = await apiGet("/api/campaigns");
  return data as unknown as ActiveCampaign[];
}

export async function fetchActiveCampaign(): Promise<ActiveCampaign | null> {
  const res = await fetch(`${_backendUrl}/api/campaigns/active`, {
    headers: { Authorization: `Bearer ${_token}` },
  });
  if (!res.ok) throw new Error(`[campaigns] GET active → ${res.status}: ${await res.text()}`);
  return res.json() as Promise<ActiveCampaign | null>;
}

export interface CreateCampaignInput {
  name: string;
  personaId: string;
  xAccounts?: string[];
  instagramAccounts?: string[];
  xKeywords?: string[];
  instagramKeywords?: string[];
  flow?: FlowStep[];
}

export async function createCampaign(input: CreateCampaignInput): Promise<string> {
  const res = await fetch(`${_backendUrl}/api/campaigns`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${_token}` },
    body: JSON.stringify(input),
  });
  if (!res.ok) throw new Error(`[campaigns] POST → ${res.status}: ${await res.text()}`);
  const data = await res.json() as { _id: string };
  return data._id;
}

export async function updateCampaign(id: string, updates: Partial<CreateCampaignInput> & { status?: string }): Promise<void> {
  const res = await fetch(`${_backendUrl}/api/campaigns/${encodeURIComponent(id)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${_token}` },
    body: JSON.stringify(updates),
  });
  if (!res.ok) throw new Error(`[campaigns] PUT → ${res.status}: ${await res.text()}`);
}

export async function deleteCampaign(id: string): Promise<void> {
  const res = await fetch(`${_backendUrl}/api/campaigns/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${_token}` },
  });
  if (!res.ok) throw new Error(`[campaigns] DELETE → ${res.status}: ${await res.text()}`);
}

export interface CycleState {
  xAccountCycle: string[];
  instagramAccountCycle: string[];
  xKeywordCycle: string[];
  instagramKeywordCycle: string[];
}

export async function getCycles(): Promise<CycleState> {
  const data = await apiGet("/api/state/cycles");
  return {
    xAccountCycle: (data.xAccountCycle as string[]) ?? [],
    instagramAccountCycle: (data.instagramAccountCycle as string[]) ?? [],
    xKeywordCycle: (data.xKeywordCycle as string[]) ?? [],
    instagramKeywordCycle: (data.instagramKeywordCycle as string[]) ?? [],
  };
}

export async function updateCycles(updates: Partial<CycleState>): Promise<void> {
  const res = await fetch(`${_backendUrl}/api/state/cycles`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${_token}` },
    body: JSON.stringify(updates),
  });
  if (!res.ok) throw new Error(`[state] PUT /api/state/cycles → ${res.status}: ${await res.text()}`);
}

export async function fetchAppConfig(): Promise<AppConfig> {
  const data = await apiGet("/api/state/app-config");
  return data as unknown as AppConfig;
}

export async function uploadCookies(platform: "x" | "instagram", cookies: unknown[], localStorage?: Record<string, string>, sessionStorage?: Record<string, string>): Promise<void> {
  await apiPost("/api/remote-bot/cookies", { platform, cookies, localStorage, sessionStorage });
}

export async function startRemoteBot(token: string): Promise<void> {
  await apiPost("/api/remote-bot/start", { token });
}

export async function stopRemoteBot(): Promise<void> {
  await apiPost("/api/remote-bot/stop", {});
}

export async function fetchRemoteBotStatus(): Promise<{ running: boolean; status: string; platform: string | null }> {
  const data = await apiGet("/api/remote-bot/status");
  return data as { running: boolean; status: string; platform: string | null };
}

export async function saveRefreshedCookies(platform: "x" | "instagram", cookies: Record<string, unknown>[], localStorage?: Record<string, string>, sessionStorage?: Record<string, string>): Promise<void> {
  await fetch(`${_backendUrl}/api/remote-bot/cookies`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${_token}` },
    body: JSON.stringify({ platform, cookies, ...(localStorage ? { localStorage } : {}), ...(sessionStorage ? { sessionStorage } : {}) }),
  }).catch(() => {}); // best-effort, don't crash the session
}

// ── Recent comment count (for seeding rate limiter) ──────────────────────────

export async function fetchRecentCommentCount(platform: string, windowMs: number): Promise<number> {
  const data = await apiGet(`/api/state/recent-comment-count?platform=${encodeURIComponent(platform)}&windowMs=${windowMs}`);
  return (data as { count: number }).count;
}

// ── Engagement checks ─────────────────────────────────────────────────────────

export interface EngagementCheck {
  _id: string;
  platform: string;
  postId: string;
  postUrl: string;
  commentUrl?: string;
  commentText: string;
  checkType: string;
  scheduledFor: string;
}

export async function fetchDueEngagementChecks(platform: string, postId?: string): Promise<EngagementCheck[]> {
  let url = `/api/engagement/due?platform=${encodeURIComponent(platform)}`;
  if (postId) url += `&postId=${encodeURIComponent(postId)}`;
  const data = await apiGet(url);
  return (data as { checks: EngagementCheck[] }).checks;
}

export async function recordEngagementResult(
  id: string,
  result: { commentFound: boolean; commentLikes: number; commentReposts: number; commentReplies: number; commentViews: number } | { failed: true },
): Promise<void> {
  await apiPost(`/api/engagement/${encodeURIComponent(id)}/result`, result);
}

export class InsufficientBalanceError extends Error {
  constructor() { super("Insufficient balance"); this.name = "InsufficientBalanceError"; }
}

export async function generateAiComment(opts: GenerateAiCommentOptions): Promise<string> {
  const body = { ...opts };
  if (!body.persona) delete body.persona; // don't send empty persona override
  const res = await fetch(`${_backendUrl}/api/ai/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${_token}` },
    body: JSON.stringify(body),
  });
  if (res.status === 402) throw new InsufficientBalanceError();
  if (!res.ok) throw new Error(`[ai] ${res.status}: ${await res.text()}`);
  const data = await res.json() as { comment?: string };
  return data.comment ?? "";
}


export interface BalanceInfo {
  balance: number | null;
  markup: number;
}

export async function fetchBalance(): Promise<BalanceInfo> {
  const data = await apiGet("/api/state/balance");
  return {
    balance: typeof data.balance === "number" ? data.balance : null,
    markup: typeof data.markup === "number" ? data.markup : 2,
  };
}
