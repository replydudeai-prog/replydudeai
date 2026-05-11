import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

const AccountSchema = z.object({
  handle: z.string().min(1),
  enabled: z.boolean().default(true),
  instructions: z.array(z.string().min(1)).default([]),
});

const KeywordSchema = z.object({
  term: z.string().min(1),
  enabled: z.boolean().default(true),
});

const PlatformsSchema = z.object({
  x: z.boolean().default(true),
  instagram: z.boolean().default(false),
});

const SearchSchema = z.object({
  enabled: z.boolean().default(false),
  keywords: z.array(KeywordSchema).default([]),
  only_within_lookback: z.boolean().default(true),
  lookback_hours: z.number().int().positive().default(24),
  query_mode: z.enum(["any", "all"]).default("any"),
  instructions: z.array(z.string().min(1)).default([]),
  max_comments_per_session: z.number().int().positive().default(5),
});

const BehaviorSchema = z.object({});

const PuppeteerSchema = z.object({
  headless: z.boolean().default(false),
  browser: z.enum(["bundled-chromium", "opera-gx", "chrome"]).default("bundled-chromium"),
  executablePath: z.string().min(1).optional(),
  userDataDir: z.string().min(1).optional(),
  killRunningBrowserOnStart: z.boolean().default(false),
  slowMoMs: z.number().int().nonnegative().default(0),
});

const ConfigSchema = z.object({
  platforms: PlatformsSchema.default(() => PlatformsSchema.parse({})),
  // Shared account list — searched across all enabled platforms.
  accounts: z.array(AccountSchema).default([]),
  // Keep x.accounts for backwards compatibility with old configs.
  x: z.object({
    handle: z.string().default(""),
    accounts: z.array(AccountSchema).default([]),
  }).default(() => ({ handle: "", accounts: [] })),
  instagram: z.object({
    handle: z.string().default(""),
    accounts: z.array(AccountSchema).default([]),
  }).default(() => ({ handle: "", accounts: [] })),
  search: SearchSchema.default(() => SearchSchema.parse({})),
  timing: z.object({}).default({}),
  ai: z.object({}).default({}),
  behavior: BehaviorSchema.default(() => BehaviorSchema.parse({})),
  puppeteer: PuppeteerSchema.default(() => PuppeteerSchema.parse({})),
  backend: z
    .object({
      // Backend API URL. Falls back to BACKEND_URL env var, then http://localhost:3000.
      url: z.string().url().optional(),
    })
    .default({}),
});

export type Config = z.infer<typeof ConfigSchema>;
export type Account = z.infer<typeof AccountSchema>;
export type Keyword = z.infer<typeof KeywordSchema>;

export function getDefaultConfigPath(): string {
  return path.resolve(process.cwd(), "config.json");
}

function expandEnvVars(value: unknown): unknown {
  if (typeof value === "string") {
    return value
      .replace(/^~(?=[/\\]|$)/, process.env.HOME ?? process.env.USERPROFILE ?? "~")
      .replace(/%([^%]+)%/g, (_, k: string) => process.env[k] ?? `%${k}%`)
      .replace(/\$\{([^}]+)\}/g, (_, k: string) => process.env[k] ?? `\${${k}}`)
      .replace(/\$([A-Z_][A-Z0-9_]*)/g, (_, k: string) => process.env[k] ?? `$${k}`);
  }
  if (Array.isArray(value)) return value.map(expandEnvVars);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, expandEnvVars(v)])
    );
  }
  return value;
}

export async function loadConfig(configPath = getDefaultConfigPath()): Promise<{ config: Config; configPath: string }> {
  const raw = await fs.readFile(configPath, "utf8");
  const parsed = expandEnvVars(JSON.parse(raw)) as Record<string, unknown>;

  // Coerce empty puppeteer path strings to undefined so the schema defaults kick in
  if (parsed.puppeteer && typeof parsed.puppeteer === "object") {
    const p = parsed.puppeteer as Record<string, unknown>;
    if (p.executablePath === "") p.executablePath = undefined;
    if (p.userDataDir === "") p.userDataDir = undefined;
  }

  // Strip blank accounts/keywords that the GUI may leave behind
  if (Array.isArray(parsed.accounts)) {
    parsed.accounts = parsed.accounts.filter((a) => String((a as Record<string, unknown>)?.handle ?? "").trim().length > 0);
  }
  if (parsed.x && typeof parsed.x === "object" && Array.isArray((parsed.x as Record<string, unknown>).accounts)) {
    (parsed.x as Record<string, unknown[]>).accounts = (
      (parsed.x as Record<string, unknown[]>).accounts
    ).filter((a) => String((a as Record<string, unknown>)?.handle ?? "").trim().length > 0);
  }
  if (parsed.search && typeof parsed.search === "object") {
    const s = parsed.search as Record<string, unknown>;
    if (Array.isArray(s.keywords)) {
      s.keywords = s.keywords.filter((k) => String((k as Record<string, unknown>)?.term ?? "").trim().length > 0);
    }
  }

  const config = ConfigSchema.parse(parsed);
  return { config, configPath };
}

export { ConfigSchema };
