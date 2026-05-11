import { useState, useEffect, FormEvent } from "react";
import MDEditor from "@uiw/react-md-editor";
import { UserRow, api, Template } from "../api";

type AccountEntry = { handle: string; enabled: boolean; instructions: string[] };
type KeywordEntry = { term: string; enabled: boolean; instructions?: string[] };
function AccountEditor({ accounts, onChange }: { accounts: AccountEntry[]; onChange: (a: AccountEntry[]) => void }) {
  const add = () => onChange([...accounts, { handle: "", enabled: true, instructions: [] }]);
  const remove = (i: number) => onChange(accounts.filter((_, j) => j !== i));
  const update = (i: number, patch: Partial<AccountEntry>) =>
    onChange(accounts.map((a, j) => j === i ? { ...a, ...patch } : a));

  return (
    <div className="acct-editor">
      {accounts.map((a, i) => (
        <div key={i} className="acct-row">
          <input type="checkbox" checked={a.enabled} title="Enabled"
            onChange={e => update(i, { enabled: e.target.checked })} />
          <div className="acct-row-main">
            <input value={a.handle} placeholder="handle (without @)"
              onChange={e => update(i, { handle: e.target.value.trim().replace(/^@/, "") })} />
            <textarea placeholder="Instructions (one per line, optional)"
              value={a.instructions.join("\n")}
              style={{ resize: "none", overflow: "hidden", minHeight: 48 }}
              ref={el => { if (el) { el.style.height = "auto"; el.style.height = el.scrollHeight + "px"; } }}
              onInput={e => { const t = e.currentTarget; t.style.height = "auto"; t.style.height = t.scrollHeight + "px"; }}
              onChange={e => update(i, { instructions: e.target.value.split("\n").map(s => s.trim()).filter(Boolean) })} />
          </div>
          <button type="button" className="acct-remove" onClick={() => remove(i)}>×</button>
        </div>
      ))}
      <button type="button" className="btn-ghost" style={{ marginTop: 8 }} onClick={add}>+ Add account</button>
    </div>
  );
}

function KeywordEditor({ keywords, onChange }: { keywords: KeywordEntry[]; onChange: (k: KeywordEntry[]) => void }) {
  const [input, setInput] = useState("");
  const add = () => {
    const term = input.trim();
    if (!term || keywords.some(k => k.term === term)) return;
    onChange([...keywords, { term, enabled: true, instructions: [] }]);
    setInput("");
  };
  const remove = (i: number) => onChange(keywords.filter((_, j) => j !== i));
  const update = (i: number, patch: Partial<KeywordEntry>) =>
    onChange(keywords.map((k, j) => j === i ? { ...k, ...patch } : k));

  return (
    <div className="acct-editor">
      {keywords.map((k, i) => (
        <div key={i} className="acct-row">
          <input type="checkbox" checked={k.enabled} title="Enabled"
            onChange={e => update(i, { enabled: e.target.checked })} />
          <div className="acct-row-main">
            <input value={k.term} placeholder="keyword or phrase"
              onChange={e => update(i, { term: e.target.value })} />
            <textarea placeholder="Instructions for this keyword (one per line, optional)"
              value={(k.instructions ?? []).join("\n")}
              style={{ resize: "none", overflow: "hidden", minHeight: 48 }}
              ref={el => { if (el) { el.style.height = "auto"; el.style.height = el.scrollHeight + "px"; } }}
              onInput={e => { const t = e.currentTarget; t.style.height = "auto"; t.style.height = t.scrollHeight + "px"; }}
              onChange={e => update(i, { instructions: e.target.value.split("\n").map(s => s.trim()).filter(Boolean) })} />
          </div>
          <button type="button" className="acct-remove" onClick={() => remove(i)}>×</button>
        </div>
      ))}
      <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
        <input value={input} onChange={e => setInput(e.target.value)}
          onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); add(); } }}
          placeholder="Type keyword and press Enter" style={{ flex: 1 }} />
        <button type="button" className="btn-ghost" onClick={add}>+ Add</button>
      </div>
    </div>
  );
}

function toDatetimeLocal(val: string | null | undefined): string {
  if (!val) return "";
  const d = new Date(val);
  if (isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

interface CreateProps { mode: "create"; }
interface EditProps { mode: "edit"; user: UserRow; }
type Props = (CreateProps | EditProps) & {
  token?: string;
  onSubmit: (data: {
    username?: string; password?: string; isAdmin?: boolean;
    aiApiKey?: string; geminiApiKey?: string;
    expiresAt?: string | null;
    aiProvider?: string; aiModel?: string; aiTemperature?: number; aiMaxOutputTokens?: number;
    maxCommentsPerAccountPerDay?: number;
    commentIntervalMin?: number; commentIntervalMax?: number; headlessMode?: boolean;
    xAccounts?: unknown[]; instagramAccounts?: unknown[];
    xKeywords?: unknown[]; instagramKeywords?: unknown[];
    platforms?: { x: boolean; instagram: boolean };
    xHandle?: string; instagramHandle?: string;
    xSearchEnabled?: boolean; instagramSearchEnabled?: boolean;
    showLiveLogsInClient?: boolean;
    debugEnabled?: boolean;
    persona?: string;
    runOnServer?: boolean;
    engagementIntervals?: [number, number, number];
    creditMarkup?: number;
  }) => Promise<void>;
  onBack: () => void;
};

export default function UserEditPage(props: Props) {
  const isEdit = props.mode === "edit";
  const existing = isEdit ? props.user : null;

  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [isAdmin, setIsAdmin] = useState(existing?.isAdmin ?? false);
  const [aiApiKey, setAiApiKey] = useState(existing?.aiApiKey ?? "");
  const [geminiKey, setGeminiKey] = useState(existing?.geminiApiKey ?? "");
  const [analysisKey, setAnalysisKey] = useState(existing?.analysisApiKey ?? "");
  const [showPassword, setShowPassword] = useState(false);
  const [showAiKey, setShowAiKey] = useState(false);
  const [showGeminiKey, setShowGeminiKey] = useState(false);
  const [showAnalysisKey, setShowAnalysisKey] = useState(false);
  const [clearAiKey, setClearAiKey] = useState(false);
  const [clearGeminiKey, setClearGeminiKey] = useState(false);
  const [clearAnalysisKey, setClearAnalysisKey] = useState(false);
  const [aiProvider, setAiProvider] = useState<"anthropic" | "openai" | "gemini" | "xai">(existing?.aiProvider ?? "anthropic");
  const [aiModel, setAiModel] = useState(existing?.aiModel ?? "claude-sonnet-4-6");
  const [aiTemperature, setAiTemperature] = useState(String(existing?.aiTemperature ?? 0.7));
  const [aiMaxOutputTokens, setAiMaxOutputTokens] = useState(String(existing?.aiMaxOutputTokens ?? 120));
  const [maxCommentsPerDay, setMaxCommentsPerDay] = useState(String(existing?.maxCommentsPerAccountPerDay ?? 10));
  const [intervalMin, setIntervalMin] = useState(String(existing?.commentIntervalMin ?? 45));
  const [intervalMax, setIntervalMax] = useState(String(existing?.commentIntervalMax ?? 90));
  const ei = existing?.engagementIntervals ?? [60, 1440, 10080];
  const [engInt1, setEngInt1] = useState(String(ei[0]));
  const [engInt2, setEngInt2] = useState(String(ei[1]));
  const [engInt3, setEngInt3] = useState(String(ei[2]));
  const [creditMarkup, setCreditMarkup] = useState(String(existing?.creditMarkup ?? 2));
  const [headlessMode, setHeadlessMode] = useState(existing?.headlessMode ?? false);
  const [showLiveLogsInClient, setShowLiveLogsInClient] = useState(existing?.showLiveLogsInClient ?? false);
  const [debugEnabled, setDebugEnabled] = useState(existing?.debugEnabled ?? false);
  const [runOnServer, setRunOnServer] = useState(existing?.runOnServer ?? false);
  const [persona, setPersona] = useState(existing?.persona ?? "");
  const [expiresAt, setExpiresAt] = useState(() => toDatetimeLocal(existing?.expiresAt));
  const [clearExpiry, setClearExpiry] = useState(false);
  const [xAccounts, setXAccounts] = useState<AccountEntry[]>(existing?.xAccounts ?? []);
  const [instagramAccounts, setInstagramAccounts] = useState<AccountEntry[]>(existing?.instagramAccounts ?? []);
  const [xKeywords, setXKeywords] = useState<KeywordEntry[]>(existing?.xKeywords ?? []);
  const [instagramKeywords, setInstagramKeywords] = useState<KeywordEntry[]>(existing?.instagramKeywords ?? []);
  const [platformX, setPlatformX] = useState(existing?.platforms?.x ?? true);
  const [platformInstagram, setPlatformInstagram] = useState(existing?.platforms?.instagram ?? false);
  const [xHandle, setXHandle] = useState(existing?.xHandle ?? "");
  const [instagramHandle, setInstagramHandle] = useState(existing?.instagramHandle ?? "");
  const [xSearchEnabled, setXSearchEnabled] = useState(existing?.xSearchEnabled ?? false);
  const [instagramSearchEnabled, setInstagramSearchEnabled] = useState(existing?.instagramSearchEnabled ?? false);

  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [selectedTemplates, setSelectedTemplates] = useState<Set<string>>(new Set());
  const [pricingModels, setPricingModels] = useState<Array<{ _id: string; provider: string; inputPer1M: number; outputPer1M: number }>>([]);

  useEffect(() => {
    if (!props.token) return;
    api.getPricing(props.token).then(({ pricing }) => {
      setPricingModels(pricing);
      // If current model isn't in pricing list for the current provider, switch to first available
      const available = pricing.filter(m => m.provider === aiProvider);
      if (available.length > 0 && !available.some(m => m._id === aiModel)) {
        setAiModel(available[0]._id);
      }
    }).catch(() => {});
  }, [props.token]);

  useEffect(() => {
    if (existing) {
      setIsAdmin(existing.isAdmin);
      setAiApiKey(existing.aiApiKey ?? "");
      setGeminiKey(existing.geminiApiKey ?? "");
      setAnalysisKey(existing.analysisApiKey ?? "");
      setExpiresAt(toDatetimeLocal(existing.expiresAt));
      setAiProvider(existing.aiProvider ?? "anthropic");
      setAiModel(existing.aiModel ?? "claude-sonnet-4-6");
      setAiTemperature(String(existing.aiTemperature ?? 0.7));
      setAiMaxOutputTokens(String(existing.aiMaxOutputTokens ?? 120));
      setMaxCommentsPerDay(String(existing.maxCommentsPerAccountPerDay ?? 10));
      setIntervalMin(String(existing.commentIntervalMin ?? 45));
      setIntervalMax(String(existing.commentIntervalMax ?? 90));
      const eii = existing.engagementIntervals ?? [60, 1440, 10080];
      setEngInt1(String(eii[0]));
      setEngInt2(String(eii[1]));
      setEngInt3(String(eii[2]));
      setCreditMarkup(String(existing.creditMarkup ?? 2));
      setHeadlessMode(existing.headlessMode ?? false);
      setShowLiveLogsInClient(existing.showLiveLogsInClient ?? false);
      setDebugEnabled(existing.debugEnabled ?? false);
      setRunOnServer(existing.runOnServer ?? false);
      setPersona(existing.persona ?? "");
      setXAccounts(existing.xAccounts ?? []);
      setInstagramAccounts(existing.instagramAccounts ?? []);
      setXKeywords(existing.xKeywords ?? []);
      setInstagramKeywords(existing.instagramKeywords ?? []);
      setPlatformX(existing.platforms?.x ?? true);
      setPlatformInstagram(existing.platforms?.instagram ?? false);
      setXHandle(existing.xHandle ?? "");
      setInstagramHandle(existing.instagramHandle ?? "");
      setXSearchEnabled(existing.xSearchEnabled ?? false);
      setInstagramSearchEnabled(existing.instagramSearchEnabled ?? false);
    }
  }, [existing]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    if (!isEdit && !username) { setError("Username is required."); return; }
    if (!isEdit && !password) { setError("Password is required."); return; }
    setLoading(true);
    try {
      let expiresAtVal: string | null | undefined = undefined;
      if (isEdit && clearExpiry) {
        expiresAtVal = null;
      } else if (expiresAt) {
        expiresAtVal = new Date(expiresAt).toISOString();
      }
      await props.onSubmit({
        ...(!isEdit && { username }),
        ...(password && { password }),
        isAdmin,
        ...(clearAiKey ? { aiApiKey: "" } : { aiApiKey: aiApiKey }),
        ...(clearGeminiKey ? { geminiApiKey: "" } : { geminiApiKey: geminiKey }),
        ...(clearAnalysisKey ? { analysisApiKey: "" } : { analysisApiKey: analysisKey }),
        ...(expiresAtVal !== undefined && { expiresAt: expiresAtVal }),
        aiProvider,
        aiModel: aiModel || pricingModels.find(m => m.provider === aiProvider)?._id || "claude-sonnet-4-6",
        aiTemperature: Number(aiTemperature),
        aiMaxOutputTokens: Number(aiMaxOutputTokens),
        maxCommentsPerAccountPerDay: Number(maxCommentsPerDay),
        commentIntervalMin: Number(intervalMin),
        commentIntervalMax: Number(intervalMax),
        engagementIntervals: [Number(engInt1), Number(engInt2), Number(engInt3)] as [number, number, number],
        creditMarkup: Number(creditMarkup) || 2,
        headlessMode,
        xAccounts,
        instagramAccounts,
        xKeywords,
        instagramKeywords,
        platforms: { x: platformX, instagram: platformInstagram },
        xHandle,
        instagramHandle,
        xSearchEnabled,
        instagramSearchEnabled,
        showLiveLogsInClient,
        debugEnabled,
        persona,
        runOnServer,
      });
    } catch (err) {
      setError((err as Error).message);
      setLoading(false);
    }
  };

  const openImport = async () => {
    if (templates.length === 0 && props.token) {
      const { templates: t } = await api.getTemplates(props.token);
      setTemplates(t);
    }
    setSelectedTemplates(new Set());
    setShowImport(true);
  };

  const applySelectedTemplates = () => {
    const selected = templates.filter(t => selectedTemplates.has(t._id));
    const toAcct = (a: { handle: string; instructions: string[] }) => ({ handle: a.handle, enabled: true, instructions: a.instructions });
    const toKw = (kw: string | { term: string; instructions?: string[] }) =>
      typeof kw === "string"
        ? { term: kw, enabled: true, instructions: [] }
        : { term: kw.term, enabled: true, instructions: kw.instructions ?? [] };

    const newAccounts = selected.flatMap(t => t.xAccounts).reduce<typeof xAccounts>((acc, a) => {
      if (acc.some(x => x.handle === a.handle)) return acc;
      return [...acc, toAcct(a)];
    }, [...xAccounts]);

    const newKeywords = selected.flatMap(t => t.keywords).reduce<typeof xKeywords>((acc, kw) => {
      if (acc.some(x => x.term === kw.term)) return acc;
      return [...acc, toKw(kw)];
    }, [...xKeywords]);

    const newIgAccounts = selected.flatMap(t => t.instagramAccounts).reduce<typeof instagramAccounts>((acc, a) => {
      if (acc.some(x => x.handle === a.handle)) return acc;
      return [...acc, toAcct(a)];
    }, [...instagramAccounts]);

    const newIgKeywords = selected.flatMap(t => t.keywords).reduce<typeof instagramKeywords>((acc, kw) => {
      if (acc.some(x => x.term === kw.term)) return acc;
      return [...acc, toKw(kw)];
    }, [...instagramKeywords]);

    setXAccounts(newAccounts);
    setXKeywords(newKeywords);
    setInstagramAccounts(newIgAccounts);
    setInstagramKeywords(newIgKeywords);
    setShowImport(false);
  };

  const hasExpiry = Boolean(existing?.expiresAt);
  const isExpired = hasExpiry && new Date(existing!.expiresAt!) < new Date();

  return (
    <div className="page">
      <header className="page-header">
        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
          <button className="btn-ghost btn-icon" onClick={props.onBack} title="Back">← Back</button>
          <div>
            <div className="page-title">
              {isEdit ? `Edit @${existing!._id}` : "New User"}
            </div>
          </div>
        </div>
        <div className="header-actions">
          <button type="button" className="btn-ghost" onClick={openImport}>Import Template</button>
          <button type="button" className="btn-ghost" onClick={props.onBack}>Cancel</button>
          <button form="user-form" type="submit" className="btn-primary" disabled={loading}>
            {loading ? "Saving…" : isEdit ? "Save changes" : "Create user"}
          </button>
        </div>
      </header>

      <main className="page-main">
        {error && <div className="error banner">{error}</div>}

        <form id="user-form" onSubmit={submit}>
          <div className="edit-grid">

            {/* Left column */}
            <div className="edit-card">
              <div className="edit-section-label">Credentials</div>

              {!isEdit && (
                <div className="field">
                  <label>Username</label>
                  <input autoFocus value={username} onChange={e => setUsername(e.target.value)} placeholder="username" />
                </div>
              )}

              <div className="field">
                <label>{isEdit ? "New password (leave blank to keep)" : "Password"}</label>
                <div className="input-reveal">
                  <input type={showPassword ? "text" : "password"} value={password}
                    onChange={e => setPassword(e.target.value)} placeholder="••••••••" />
                  <button type="button" className="reveal-btn"
                    onClick={() => setShowPassword(v => !v)} title={showPassword ? "Hide" : "Show"}>
                    {showPassword ? "🙈" : "👁"}
                  </button>
                </div>
              </div>

              <div className="edit-section-label" style={{ marginTop: 8 }}>API Keys</div>

              <div className="field">
                <label>Reply generation key <span style={{ fontSize: 12, color: "var(--muted)" }}>(used to write comments)</span></label>
                <div className="input-reveal">
                  <input type={showAiKey ? "text" : "password"} value={aiApiKey}
                    disabled={clearAiKey}
                    onChange={e => setAiApiKey(e.target.value)}
                    placeholder={aiProvider === "anthropic" ? "sk-ant-…" : aiProvider === "gemini" ? "AIza…" : aiProvider === "xai" ? "xai-…" : "sk-…"} />
                  <button type="button" className="reveal-btn"
                    onClick={() => setShowAiKey(v => !v)} title={showAiKey ? "Hide" : "Show"}>
                    {showAiKey ? "🙈" : "👁"}
                  </button>
                </div>
                {isEdit && existing?.hasAiKey && (
                  <div className="field-inline" style={{ marginTop: 4 }}>
                    <input type="checkbox" id="clearAiKey" checked={clearAiKey}
                      onChange={e => { setClearAiKey(e.target.checked); if (e.target.checked) setAiApiKey(""); }} />
                    <label htmlFor="clearAiKey" style={{ fontSize: 13, color: "var(--muted)" }}>Remove key</label>
                  </div>
                )}
              </div>

              <div className="field">
                <label>Media context key <span style={{ fontSize: 12, color: "var(--muted)" }}>(Google Gemini — reads images &amp; videos)</span></label>
                <div className="input-reveal">
                  <input type={showGeminiKey ? "text" : "password"} value={geminiKey}
                    disabled={clearGeminiKey}
                    onChange={e => setGeminiKey(e.target.value)}
                    placeholder="AIza…" />
                  <button type="button" className="reveal-btn"
                    onClick={() => setShowGeminiKey(v => !v)} title={showGeminiKey ? "Hide" : "Show"}>
                    {showGeminiKey ? "🙈" : "👁"}
                  </button>
                </div>
                {isEdit && existing?.hasGeminiKey && (
                  <div className="field-inline" style={{ marginTop: 4 }}>
                    <input type="checkbox" id="clearGeminiKey" checked={clearGeminiKey}
                      onChange={e => { setClearGeminiKey(e.target.checked); if (e.target.checked) setGeminiKey(""); }} />
                    <label htmlFor="clearGeminiKey" style={{ fontSize: 13, color: "var(--muted)" }}>Remove key</label>
                  </div>
                )}
              </div>

              <div className="field">
                <label>Analysis key <span style={{ fontSize: 12, color: "var(--muted)" }}>(Anthropic — Claude Opus for campaign analysis &amp; AI creation)</span></label>
                <div className="input-reveal">
                  <input type={showAnalysisKey ? "text" : "password"} value={analysisKey}
                    disabled={clearAnalysisKey}
                    onChange={e => setAnalysisKey(e.target.value)}
                    placeholder="sk-ant-…" />
                  <button type="button" className="reveal-btn"
                    onClick={() => setShowAnalysisKey(v => !v)} title={showAnalysisKey ? "Hide" : "Show"}>
                    {showAnalysisKey ? "🙈" : "👁"}
                  </button>
                </div>
                {isEdit && existing?.hasAnalysisKey && (
                  <div className="field-inline" style={{ marginTop: 4 }}>
                    <input type="checkbox" id="clearAnalysisKey" checked={clearAnalysisKey}
                      onChange={e => { setClearAnalysisKey(e.target.checked); if (e.target.checked) setAnalysisKey(""); }} />
                    <label htmlFor="clearAnalysisKey" style={{ fontSize: 13, color: "var(--muted)" }}>Remove key</label>
                  </div>
                )}
              </div>

              <div className="edit-section-label" style={{ marginTop: 8 }}>Platforms &amp; Handles</div>

              <div className="field field-inline">
                <input type="checkbox" id="platformX" checked={platformX}
                  onChange={e => setPlatformX(e.target.checked)} />
                <label htmlFor="platformX">X / Twitter enabled</label>
              </div>
              <div className="field">
                <label>X handle (without @)</label>
                <input value={xHandle} onChange={e => setXHandle(e.target.value.trim().replace(/^@/, ""))}
                  placeholder="e.g. myhandle" />
              </div>

              <div className="field field-inline">
                <input type="checkbox" id="platformInstagram" checked={platformInstagram}
                  onChange={e => setPlatformInstagram(e.target.checked)} />
                <label htmlFor="platformInstagram">Instagram enabled</label>
              </div>
              <div className="field">
                <label>Instagram handle (without @)</label>
                <input value={instagramHandle} onChange={e => setInstagramHandle(e.target.value.trim().replace(/^@/, ""))}
                  placeholder="e.g. myhandle" />
              </div>
            </div>

            {/* Right column */}
            <div className="edit-card">
              <div className="edit-section-label">AI Settings</div>

              <div className="field">
                <label>Provider</label>
                <select value={aiProvider} onChange={e => {
                  const p = e.target.value as "anthropic" | "openai" | "gemini" | "xai";
                  setAiProvider(p);
                  const first = pricingModels.find(m => m.provider === p);
                  if (first) setAiModel(first._id);
                }}>
                  <option value="anthropic">Anthropic (Claude)</option>
                  <option value="openai">OpenAI (GPT)</option>
                  <option value="gemini">Google (Gemini)</option>
                  <option value="xai">xAI (Grok)</option>
                </select>
              </div>

              <div className="field">
                <label>Model</label>
                <select value={aiModel} onChange={e => setAiModel(e.target.value)}>
                  {pricingModels.filter(m => m.provider === aiProvider).map(m => (
                    <option key={m._id} value={m._id}>
                      {m._id} — ${m.inputPer1M.toFixed(2)} / ${m.outputPer1M.toFixed(2)} per 1M
                    </option>
                  ))}
                  {pricingModels.filter(m => m.provider === aiProvider).length === 0 && (
                    <option value={aiModel}>{aiModel}</option>
                  )}
                </select>
              </div>

              <div style={{ display: "flex", gap: 12 }}>
                <div className="field" style={{ flex: 1 }}>
                  <label>Temperature (0–1)</label>
                  <input type="number" min="0" max="1" step="0.05" value={aiTemperature}
                    onChange={e => setAiTemperature(e.target.value)} />
                </div>
                <div className="field" style={{ flex: 1 }}>
                  <label>Max output tokens</label>
                  <input type="number" min="1" step="1" value={aiMaxOutputTokens}
                    onChange={e => setAiMaxOutputTokens(e.target.value)} />
                </div>
              </div>

              <div className="edit-section-label" style={{ marginTop: 8 }}>Behavior</div>

              <div className="field">
                <label>Comments / account / day</label>
                <input type="number" min="1" step="1" value={maxCommentsPerDay}
                  onChange={e => setMaxCommentsPerDay(e.target.value)} />
              </div>

              <div style={{ display: "flex", gap: 12 }}>
                <div className="field" style={{ flex: 1 }}>
                  <label>Run interval min (min)</label>
                  <input type="number" min="1" step="1" value={intervalMin}
                    onChange={e => setIntervalMin(e.target.value)} />
                </div>
                <div className="field" style={{ flex: 1 }}>
                  <label>Run interval max (min)</label>
                  <input type="number" min="1" step="1" value={intervalMax}
                    onChange={e => setIntervalMax(e.target.value)} />
                </div>
              </div>

              <div className="edit-section-label" style={{ marginTop: 12 }}>Engagement Check Intervals (minutes)</div>
              <div style={{ display: "flex", gap: 12 }}>
                <div className="field" style={{ flex: 1 }}>
                  <label>1st check</label>
                  <input type="number" min="1" step="1" value={engInt1}
                    onChange={e => setEngInt1(e.target.value)} />
                </div>
                <div className="field" style={{ flex: 1 }}>
                  <label>2nd check</label>
                  <input type="number" min="1" step="1" value={engInt2}
                    onChange={e => setEngInt2(e.target.value)} />
                </div>
                <div className="field" style={{ flex: 1 }}>
                  <label>3rd check</label>
                  <input type="number" min="1" step="1" value={engInt3}
                    onChange={e => setEngInt3(e.target.value)} />
                </div>
              </div>

              <div className="field" style={{ maxWidth: 200 }}>
                <label>Credit markup (multiplier)</label>
                <input type="number" min="1" step="0.1" value={creditMarkup}
                  onChange={e => setCreditMarkup(e.target.value)} />
                <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 4 }}>User is charged: real cost × {creditMarkup || "2"}</div>
              </div>

              <div className="field field-inline">
                <input type="checkbox" id="headlessMode" checked={headlessMode}
                  onChange={e => setHeadlessMode(e.target.checked)} />
                <label htmlFor="headlessMode">Headless browser (no visible window)</label>
              </div>

              <div className="field field-inline">
                <input type="checkbox" id="showLiveLogsInClient" checked={showLiveLogsInClient}
                  onChange={e => setShowLiveLogsInClient(e.target.checked)} />
                <label htmlFor="showLiveLogsInClient">Show live logs in client app</label>
              </div>

              <div className="field field-inline">
                <input type="checkbox" id="runOnServer" checked={runOnServer}
                  onChange={e => { setRunOnServer(e.target.checked); if (e.target.checked) setHeadlessMode(true); }} />
                <label htmlFor="runOnServer">Run bot on server (headless, persistent)</label>
              </div>

<div className="edit-section-label" style={{ marginTop: 8 }}>Persona</div>

              <div className="field">
                <label>Global AI persona</label>
                <div data-color-mode="dark">
                  <MDEditor
                    value={persona}
                    onChange={v => setPersona(v ?? "")}
                    height={220}
                    preview="edit"
                  />
                </div>
                <div className="hint">Applied to every reply across all platforms, accounts, keywords, and mentions. Use markdown to structure it.</div>
              </div>

<div className="edit-section-label" style={{ marginTop: 8 }}>Keyword search</div>

              <div className="field field-inline">
                <input type="checkbox" id="xSearchEnabled" checked={xSearchEnabled}
                  onChange={e => setXSearchEnabled(e.target.checked)} />
                <label htmlFor="xSearchEnabled">Enable keyword search on X / Twitter</label>
              </div>
              <div className="field field-inline">
                <input type="checkbox" id="instagramSearchEnabled" checked={instagramSearchEnabled}
                  onChange={e => setInstagramSearchEnabled(e.target.checked)} />
                <label htmlFor="instagramSearchEnabled">Enable keyword search on Instagram</label>
              </div>

              <div className="edit-section-label" style={{ marginTop: 8 }}>Access</div>

              <div className="field">
                <label>
                  Access expires
                  {isExpired && <span className="badge badge-red" style={{ marginLeft: 8 }}>expired</span>}
                </label>
                <input
                  type="datetime-local"
                  value={clearExpiry ? "" : expiresAt}
                  disabled={clearExpiry}
                  onChange={e => { setExpiresAt(e.target.value); setClearExpiry(false); }}
                />
                {isEdit && hasExpiry && (
                  <div className="field-inline" style={{ marginTop: 6 }}>
                    <input type="checkbox" id="clearExpiry" checked={clearExpiry}
                      onChange={e => { setClearExpiry(e.target.checked); if (e.target.checked) setExpiresAt(""); }} />
                    <label htmlFor="clearExpiry" style={{ fontSize: 13, color: "var(--muted)" }}>Remove expiry (never expires)</label>
                  </div>
                )}
                <span style={{ fontSize: 12, color: "var(--muted)" }}>Leave blank for no expiry</span>
              </div>

              <div className="field field-inline">
                <input type="checkbox" id="isAdmin" checked={isAdmin} onChange={e => setIsAdmin(e.target.checked)} />
                <label htmlFor="isAdmin">Admin</label>
              </div>
            </div>

          </div>

          <div className="edit-social-grid">
            <div className="edit-card">
              <div className="edit-section-label">X / Twitter — Accounts</div>
              <AccountEditor accounts={xAccounts} onChange={setXAccounts} />
              <div className="edit-section-label" style={{ marginTop: 16 }}>X / Twitter — Keywords</div>
              <KeywordEditor keywords={xKeywords} onChange={setXKeywords} />
            </div>
            <div className="edit-card">
              <div className="edit-section-label">Instagram — Accounts</div>
              <AccountEditor accounts={instagramAccounts} onChange={setInstagramAccounts} />
              <div className="edit-section-label" style={{ marginTop: 16 }}>Instagram — Keywords</div>
              <KeywordEditor keywords={instagramKeywords} onChange={setInstagramKeywords} />
            </div>
          </div>

        </form>
      </main>

      {showImport && (
        <div className="modal-overlay" onClick={e => e.target === e.currentTarget && setShowImport(false)}>
          <div className="modal modal-sm">
            <div className="modal-header"><h2>Import Templates</h2></div>
            <p style={{ color: "var(--muted)", fontSize: 13, margin: "0 0 4px" }}>
              Accounts and keywords will be merged into the current config.
            </p>
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {templates.map(t => (
                <label key={t._id} style={{ display: "flex", alignItems: "flex-start", gap: 10, padding: "10px 14px", borderRadius: 8, border: "1px solid var(--border)", cursor: "pointer", background: selectedTemplates.has(t._id) ? "var(--surface2)" : "transparent" }}>
                  <input type="checkbox" checked={selectedTemplates.has(t._id)} style={{ marginTop: 2, flexShrink: 0 }}
                    onChange={e => setSelectedTemplates(prev => {
                      const next = new Set(prev);
                      e.target.checked ? next.add(t._id) : next.delete(t._id);
                      return next;
                    })} />
                  <div>
                    <div style={{ fontWeight: 600 }}>{t._id}</div>
                    {t.description && <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 2 }}>{t.description}</div>}
                  </div>
                </label>
              ))}
            </div>
            <div className="modal-footer">
              <button className="btn-ghost" onClick={() => setShowImport(false)}>Cancel</button>
              <button className="btn-primary" disabled={selectedTemplates.size === 0} onClick={applySelectedTemplates}>
                Import {selectedTemplates.size > 0 ? `(${selectedTemplates.size})` : ""}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
