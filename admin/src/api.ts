const BASE = `${import.meta.env.VITE_BACKEND_URL ?? ""}/api`;

export interface UserRow {
  _id: string;
  isAdmin: boolean;
  hasAiKey: boolean;
  hasGeminiKey: boolean;
  hasAnalysisKey: boolean;
  aiApiKey: string | null;
  geminiApiKey: string | null;
  analysisApiKey: string | null;
  createdAt: string;
  expiresAt: string | null;
  aiProvider: "anthropic" | "openai" | "gemini" | "xai";
  aiModel: string;
  aiTemperature: number;
  aiMaxOutputTokens: number;
  maxCommentsPerAccountPerDay: number;
  commentIntervalMin: number;
  commentIntervalMax: number;
  headlessMode: boolean;
  xAccounts: Array<{ handle: string; enabled: boolean; instructions: string[] }>;
  instagramAccounts: Array<{ handle: string; enabled: boolean; instructions: string[] }>;
  xKeywords: Array<{ term: string; enabled: boolean; instructions?: string[] }>;
  instagramKeywords: Array<{ term: string; enabled: boolean; instructions?: string[] }>;
  platforms: { x: boolean; instagram: boolean };
  xHandle: string;
  instagramHandle: string;
  xSearchEnabled: boolean;
  instagramSearchEnabled: boolean;
  flowSettings: {
    mentionsCount: number;
    scrollAfterMentionsSec: { min: number; max: number };
    scrollAfterAccountSec: { min: number; max: number };
    scrollAfterKeywordSec: { min: number; max: number };
    scrollWaitPerPostMs: { min: number; max: number };
  };
  showLiveLogsInClient: boolean;
  debugEnabled: boolean;
  persona?: string;
  runOnServer: boolean;
  serverBotStatus: "idle" | "running" | "error" | "scheduled";
  serverBotNextRunAt: string | null;
  hasServerToken: boolean;
  hasCookies: boolean;
  loginExpiredPlatforms: string[];
  engagementIntervals: [number, number, number];
  balance: number | null;
  creditMarkup: number;
}

async function req(token: string, method: string, path: string, body?: unknown): Promise<unknown> {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json() as { error?: string };
  if (!res.ok) throw new Error(data.error ?? res.statusText);
  return data;
}

export interface StatsDetail {
  summary: { total: number; text: number; image: number; video: number; totalSpendUsd: number };
  byAccount: Array<{ handle: string; count: number; lastAt: string; platform: string; totalSpendUsd: number }>;
  byMention: Array<{ platform: string; count: number; lastAt: string }>;
  byKeyword: Array<{ term: string;   count: number; lastAt: string; platform: string; totalSpendUsd: number }>;
  dailyActivity:   Array<{ date: string; text: number; image: number; video: number; total: number }>;
  accountTimeline: Array<{ date: string; handle: string; count: number }>;
  mentionTimeline: Array<{ date: string; platform: string; count: number }>;
  keywordTimeline: Array<{ date: string; term: string;   count: number }>;
  spendTimeline:   Array<{ date: string; handle: string; spend: number }>;
  comments: Array<{
    postUrl: string | null; commentText: string | null; commentedAt: string;
    mediaType: "text" | "image" | "video"; platform: string;
    source: "account" | "search" | "mention" | null;
    accountHandle: string | null; searchTerm: string | null;
  }>;
}

export interface Template {
  _id: string;
  description?: string;
  xAccounts: Array<{ handle: string; instructions: string[] }>;
  instagramAccounts: Array<{ handle: string; instructions: string[] }>;
  keywords: Array<{ term: string; instructions: string[] }>;
}

export interface PricingRow {
  _id: string;        // model name
  provider: string;
  inputPer1M: number;
  outputPer1M: number;
  defaultTemperature?: number;
  defaultMaxOutputTokens?: number;
}

export interface ErrorRow {
  _id: string;
  userId: string;
  platform: string;
  context: string;
  message: string;
  stack?: string;
  url?: string;
  screenshotBase64?: string;
  occurredAt: string;
}

export interface Persona {
  _id: string;
  userId: string;
  name: string;
  text: string;
  createdAt: string;
}

export type FlowStepType = "scroll" | "account" | "keyword" | "mentions";
export interface FlowStep {
  type: FlowStepType;
  durationSecMin?: number;
  durationSecMax?: number;
  count?: number;
}

export interface Campaign {
  _id: string;
  userId: string;
  name: string;
  status: "active" | "paused" | "draft";
  personaId: string;
  personaName?: string;
  xAccounts: string[];
  instagramAccounts: string[];
  xKeywords: string[];
  instagramKeywords: string[];
  flow: FlowStep[];
  createdAt: string;
  updatedAt: string;
}

export const api = {
  checkSetup: async (): Promise<{ needsSetup: boolean }> => {
    const res = await fetch(`${BASE}/auth/setup-status`);
    const data = await res.json() as { needsSetup?: boolean; error?: string };
    if (!res.ok) throw new Error(data.error ?? `Backend error ${res.status}`);
    return { needsSetup: Boolean(data.needsSetup) };
  },

  setup: async (username: string, password: string): Promise<void> => {
    const res = await fetch(`${BASE}/auth/setup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });
    const data = await res.json() as { error?: string };
    if (!res.ok) throw new Error(data.error ?? "Setup failed");
  },

  login: async (username: string, password: string): Promise<{ token: string; userId: string }> => {
    const res = await fetch(`${BASE}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });
    const data = await res.json() as { token?: string; userId?: string; error?: string };
    if (!res.ok || !data.token) throw new Error(data.error ?? "Login failed");
    return { token: data.token, userId: data.userId! };
  },

  listUsers: (token: string): Promise<UserRow[]> =>
    req(token, "GET", "/admin/users") as Promise<UserRow[]>,

  createUser: (token: string, data: {
    username: string; password: string; isAdmin?: boolean;
    aiApiKey?: string; geminiApiKey?: string; expiresAt?: string;
    aiProvider?: string; aiModel?: string; aiTemperature?: number; aiMaxOutputTokens?: number;
    maxCommentsPerAccountPerDay?: number;
    commentIntervalMin?: number; commentIntervalMax?: number; headlessMode?: boolean;
    xAccounts?: unknown[]; instagramAccounts?: unknown[];
    xKeywords?: unknown[]; instagramKeywords?: unknown[];
    platforms?: { x: boolean; instagram: boolean };
    xHandle?: string; instagramHandle?: string;
    xSearchEnabled?: boolean; instagramSearchEnabled?: boolean;
    flowSettings?: UserRow["flowSettings"];
    showLiveLogsInClient?: boolean;
    debugEnabled?: boolean;
    persona?: string;
  }) => req(token, "POST", "/admin/users", data),

  updateUser: (token: string, id: string, data: {
    password?: string; isAdmin?: boolean;
    aiApiKey?: string; geminiApiKey?: string; expiresAt?: string | null;
    aiProvider?: string; aiModel?: string; aiTemperature?: number; aiMaxOutputTokens?: number;
    maxCommentsPerAccountPerDay?: number;
    commentIntervalMin?: number; commentIntervalMax?: number; headlessMode?: boolean;
    xAccounts?: unknown[]; instagramAccounts?: unknown[];
    xKeywords?: unknown[]; instagramKeywords?: unknown[];
    platforms?: { x: boolean; instagram: boolean };
    xHandle?: string; instagramHandle?: string;
    xSearchEnabled?: boolean; instagramSearchEnabled?: boolean;
    flowSettings?: UserRow["flowSettings"];
    showLiveLogsInClient?: boolean;
    debugEnabled?: boolean;
    persona?: string;
  }) => req(token, "PUT", `/admin/users/${encodeURIComponent(id)}`, data),

  renameUser: (token: string, id: string, newUsername: string): Promise<{ ok: boolean; newId: string }> =>
    req(token, "POST", `/admin/users/${encodeURIComponent(id)}/rename`, { newUsername }) as Promise<{ ok: boolean; newId: string }>,

  listErrorCounts: (token: string): Promise<{ counts: Record<string, number> }> =>
    req(token, "GET", "/admin/error-counts") as Promise<{ counts: Record<string, number> }>,

  markErrorsSeen: (token: string, userId: string): Promise<{ ok: boolean }> =>
    req(token, "POST", `/admin/errors/mark-seen?userId=${encodeURIComponent(userId)}`) as Promise<{ ok: boolean }>,

  deleteUser: (token: string, id: string) =>
    req(token, "DELETE", `/admin/users/${encodeURIComponent(id)}`),

  startBot: (token: string, id: string): Promise<{ ok: boolean }> =>
    req(token, "POST", `/admin/users/${encodeURIComponent(id)}/bot/start`) as Promise<{ ok: boolean }>,

  stopBot: (token: string, id: string): Promise<{ ok: boolean }> =>
    req(token, "POST", `/admin/users/${encodeURIComponent(id)}/bot/stop`) as Promise<{ ok: boolean }>,

  listErrors: (token: string, userId: string, limit = 100): Promise<{ errors: ErrorRow[] }> =>
    req(token, "GET", `/admin/errors?userId=${encodeURIComponent(userId)}&limit=${limit}`) as Promise<{ errors: ErrorRow[] }>,

  clearErrors: (token: string, userId: string): Promise<{ deleted: number }> =>
    req(token, "DELETE", `/admin/errors?userId=${encodeURIComponent(userId)}`) as Promise<{ deleted: number }>,

  listLogs: (token: string, userId: string, limit = 200): Promise<{ logs: Array<{ _id: string; userId: string; ts: string; level: string; platform: string; context: string; message: string }> }> =>
    req(token, "GET", `/admin/logs?userId=${encodeURIComponent(userId)}&limit=${limit}`) as Promise<{ logs: Array<{ _id: string; userId: string; ts: string; level: string; platform: string; context: string; message: string }> }>,

  clearLogs: (token: string, userId: string): Promise<{ deleted: number }> =>
    req(token, "DELETE", `/admin/logs?userId=${encodeURIComponent(userId)}`) as Promise<{ deleted: number }>,

  getPricing: (token: string): Promise<{ pricing: PricingRow[] }> =>
    req(token, "GET", "/admin/pricing") as Promise<{ pricing: PricingRow[] }>,

  updatePricing: (token: string, pricing: Array<{ model: string; provider: string; inputPer1M: number; outputPer1M: number; defaultTemperature?: number; defaultMaxOutputTokens?: number }>): Promise<{ ok: boolean }> =>
    req(token, "PUT", "/admin/pricing", { pricing }) as Promise<{ ok: boolean }>,

  getTemplates: (token: string): Promise<{ templates: Template[] }> =>
    req(token, "GET", "/admin/templates") as Promise<{ templates: Template[] }>,

  createTemplate: (token: string, t: { name: string; description?: string; xAccounts: Array<{ handle: string; instructions: string[] }>; instagramAccounts: Array<{ handle: string; instructions: string[] }>; keywords: Array<{ term: string; instructions: string[] }> }): Promise<{ ok: boolean }> =>
    req(token, "POST", "/admin/templates", t) as Promise<{ ok: boolean }>,

  updateTemplate: (token: string, id: string, t: Omit<Template, "_id">): Promise<{ ok: boolean }> =>
    req(token, "PUT", `/admin/templates/${encodeURIComponent(id)}`, t) as Promise<{ ok: boolean }>,

  deleteTemplate: (token: string, id: string): Promise<{ ok: boolean }> =>
    req(token, "DELETE", `/admin/templates/${encodeURIComponent(id)}`) as Promise<{ ok: boolean }>,

  getUserStats: (token: string, userId: string, platform = "all", from?: string, to?: string): Promise<StatsDetail> => {
    const params = new URLSearchParams({ platform });
    if (from) params.set("from", from);
    if (to)   params.set("to", to);
    return req(token, "GET", `/admin/users/${encodeURIComponent(userId)}/stats?${params}`) as Promise<StatsDetail>;
  },

  // Personas
  listPersonas: (token: string, userId: string): Promise<Persona[]> =>
    req(token, "GET", `/admin/users/${encodeURIComponent(userId)}/personas`) as Promise<Persona[]>,

  createPersona: (token: string, userId: string, name: string, text: string): Promise<{ _id: string }> =>
    req(token, "POST", `/admin/users/${encodeURIComponent(userId)}/personas`, { name, text }) as Promise<{ _id: string }>,

  updatePersona: (token: string, userId: string, personaId: string, name: string, text: string): Promise<{ ok: boolean }> =>
    req(token, "PUT", `/admin/users/${encodeURIComponent(userId)}/personas/${encodeURIComponent(personaId)}`, { name, text }) as Promise<{ ok: boolean }>,

  deletePersona: (token: string, userId: string, personaId: string): Promise<{ ok: boolean }> =>
    req(token, "DELETE", `/admin/users/${encodeURIComponent(userId)}/personas/${encodeURIComponent(personaId)}`) as Promise<{ ok: boolean }>,

  // Campaigns
  listCampaigns: (token: string, userId: string): Promise<Campaign[]> =>
    req(token, "GET", `/admin/users/${encodeURIComponent(userId)}/campaigns`) as Promise<Campaign[]>,

  createCampaign: (token: string, userId: string, data: Omit<Campaign, "_id" | "userId" | "createdAt" | "updatedAt" | "personaName">): Promise<{ _id: string }> =>
    req(token, "POST", `/admin/users/${encodeURIComponent(userId)}/campaigns`, data) as Promise<{ _id: string }>,

  updateCampaign: (token: string, userId: string, campaignId: string, data: Partial<Omit<Campaign, "_id" | "userId" | "createdAt" | "updatedAt" | "personaName">>): Promise<{ ok: boolean }> =>
    req(token, "PUT", `/admin/users/${encodeURIComponent(userId)}/campaigns/${encodeURIComponent(campaignId)}`, data) as Promise<{ ok: boolean }>,

  deleteCampaign: (token: string, userId: string, campaignId: string): Promise<{ ok: boolean }> =>
    req(token, "DELETE", `/admin/users/${encodeURIComponent(userId)}/campaigns/${encodeURIComponent(campaignId)}`) as Promise<{ ok: boolean }>,

  getCampaignStats: (token: string, userId: string, campaignId: string): Promise<{
    total: number;
    bySource: Record<string, number>;
    byAccount: Record<string, number>;
    byKeyword: Record<string, number>;
    byPlatform: Record<string, number>;
    byDay: Record<string, number>;
    totalCommentLikes: number;
    byPlatformTotals: Record<string, { comments: number; commentLikes: number; commentReposts: number; commentReplies: number; commentViews: number }>;
    comments: Array<{
      postUrl: string | null; commentText: string | null; commentedAt: string;
      source: string | null; accountHandle: string | null; searchTerm: string | null;
      platform: string | null; mediaType: string;
      engagement: Record<string, { commentFound: boolean; commentLikes: number; commentReposts: number; commentReplies: number; commentViews: number } | null>;
    }>;
    engagement: Record<string, { checks: number; commentFoundPct: number; avgCommentLikes: number; avgCommentReplies: number; avgCommentViews: number }>;
    engagementPending: number;
  }> =>
    req(token, "GET", `/admin/users/${encodeURIComponent(userId)}/campaigns/${encodeURIComponent(campaignId)}/stats`) as Promise<any>,

  getBalance: (token: string, userId: string): Promise<{ balance: number | null; markup: number; transactions: BalanceTransaction[] }> =>
    req(token, "GET", `/admin/users/${encodeURIComponent(userId)}/balance`) as Promise<{ balance: number | null; markup: number; transactions: BalanceTransaction[] }>,

  topUpBalance: (token: string, userId: string, amount: number, note?: string): Promise<{ ok: boolean; balance: number | null }> =>
    req(token, "POST", `/admin/users/${encodeURIComponent(userId)}/balance`, { amount, note }) as Promise<{ ok: boolean; balance: number | null }>,

  getCampaignAiLogs: (token: string, userId: string): Promise<Array<{ _id: string; ts: string; message: string; payload?: Record<string, unknown> }>> =>
    req(token, "GET", `/admin/users/${encodeURIComponent(userId)}/campaign-ai-logs?limit=100`) as Promise<Array<{ _id: string; ts: string; message: string; payload?: Record<string, unknown> }>>,

};

export interface BalanceTransaction {
  _id: string;
  userId: string;
  type: "credit" | "debit";
  amount: number;
  realCostUsd?: number;
  description: string;
  campaignId?: string;
  ts: string;
}
