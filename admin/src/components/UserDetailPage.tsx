import { useState, useEffect } from "react";
import { UserRow, BalanceTransaction, api } from "../api";
import ErrorsModal from "./ErrorsModal";

function CampaignAiLogs({ token, userId }: { token: string; userId: string }) {
  const [logs, setLogs] = useState<Array<{ _id: string; ts: string; message: string; payload?: Record<string, unknown> }> | null>(null);
  const [loading, setLoading] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState<string>("all");

  const load = async () => {
    setLoading(true);
    try {
      const data = await api.getCampaignAiLogs(token, userId);
      setLogs(data);
    } catch { /* ignore */ }
    finally { setLoading(false); }
  };

  const toggle = (id: string) => {
    setExpanded(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const labels = ["all", "generate-step1-research", "generate-trends-fetched", "generate-step2-config", "analyze-step1-research", "analyze-trends-fetched", "analyze-step2-analysis"];
  const filtered = (logs ?? []).filter(l => filter === "all" || (l.payload as Record<string, unknown>)?.label === filter);

  return (
    <div className="detail-card" style={{ marginTop: 16 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
        <div style={{ fontWeight: 700, fontSize: 14 }}>Campaign AI Logs</div>
        <button className="btn-ghost" onClick={load} disabled={loading} style={{ fontSize: 12 }}>
          {loading ? "Loading…" : logs ? "↻ Refresh" : "Load logs"}
        </button>
      </div>

      {logs && (
        <>
          <div style={{ display: "flex", gap: 4, marginBottom: 10, flexWrap: "wrap" }}>
            {labels.map(l => (
              <button key={l} onClick={() => setFilter(l)}
                style={{ fontSize: 10, padding: "2px 8px", borderRadius: 4, border: "1px solid var(--border)", cursor: "pointer",
                  background: filter === l ? "rgba(99,102,241,.15)" : "transparent", color: filter === l ? "#a5b4fc" : "var(--muted)" }}>
                {l === "all" ? "All" : l.replace("generate-", "gen ").replace("analyze-", "ana ").replace("-", " ")}
              </button>
            ))}
          </div>

          {filtered.length === 0 && <div style={{ color: "var(--muted)", fontSize: 12 }}>No logs found</div>}

          {filtered.map(log => {
            const p = (log.payload ?? {}) as Record<string, unknown>;
            const isOpen = expanded.has(log._id);
            return (
              <div key={log._id} style={{ borderBottom: "1px solid rgba(255,255,255,.04)", padding: "8px 0" }}>
                <div onClick={() => toggle(log._id)} style={{ cursor: "pointer", display: "flex", gap: 8, alignItems: "center" }}>
                  <span style={{ fontSize: 10, color: "var(--muted)", minWidth: 130 }}>{new Date(log.ts).toLocaleString()}</span>
                  <span style={{ fontSize: 11, fontWeight: 600, color: "#a5b4fc" }}>{String(p.label ?? "")}</span>
                  <span style={{ fontSize: 10, color: "var(--muted)" }}>{String(p.model ?? "")}</span>
                  <span style={{ fontSize: 10, color: "var(--muted)", marginLeft: "auto" }}>${Number(p.costUsd ?? 0).toFixed(6)}</span>
                  <span style={{ fontSize: 10, color: "var(--muted)" }}>{isOpen ? "▼" : "▶"}</span>
                </div>
                {isOpen && (
                  <div style={{ marginTop: 8, fontSize: 11, display: "flex", flexDirection: "column", gap: 8 }}>
                    <div>
                      <div style={{ fontWeight: 600, color: "var(--muted)", fontSize: 10, marginBottom: 2 }}>SYSTEM PROMPT</div>
                      <pre style={{ whiteSpace: "pre-wrap", background: "rgba(0,0,0,.2)", padding: 8, borderRadius: 4, maxHeight: 200, overflowY: "auto", color: "#d4d4e8", fontSize: 10 }}>
                        {String(p.systemPrompt ?? "")}
                      </pre>
                    </div>
                    <div>
                      <div style={{ fontWeight: 600, color: "var(--muted)", fontSize: 10, marginBottom: 2 }}>USER PROMPT ({Number(p.responseLength ?? 0)} chars response)</div>
                      <pre style={{ whiteSpace: "pre-wrap", background: "rgba(0,0,0,.2)", padding: 8, borderRadius: 4, maxHeight: 300, overflowY: "auto", color: "#d4d4e8", fontSize: 10 }}>
                        {String(p.userPrompt ?? "")}
                      </pre>
                    </div>
                    <div>
                      <div style={{ fontWeight: 600, color: "var(--muted)", fontSize: 10, marginBottom: 2 }}>AI RESPONSE</div>
                      <pre style={{ whiteSpace: "pre-wrap", background: "rgba(0,0,0,.15)", padding: 8, borderRadius: 4, maxHeight: 400, overflowY: "auto", color: "#c4f0c4", fontSize: 10, border: "1px solid rgba(34,197,94,.1)" }}>
                        {(() => { try { return JSON.stringify(JSON.parse(String(p.response ?? "")), null, 2); } catch { return String(p.response ?? ""); } })()}
                      </pre>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </>
      )}
    </div>
  );
}

interface Props {
  user: UserRow;
  errorCount: number;
  token: string;
  onEdit: () => void;
  onConfigureFlow: () => void;
  onViewLogs: () => void;
  onViewStats: () => void;
  onViewPersonas: () => void;
  onViewCampaigns: () => void;
  onDelete: () => void;
  onBack: () => void;
  onErrorsViewed: () => void;
  onErrorsCleared: () => void;
  onRename: (newUsername: string) => Promise<void>;
  onToggleDebug: (enabled: boolean) => Promise<void>;
}

function Section({ title }: { title: string }) {
  return <div className="detail-section-label">{title}</div>;
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="detail-row">
      <span className="detail-label">{label}</span>
      <span className="detail-value">{children}</span>
    </div>
  );
}

function KeyBadge({ has }: { has: boolean }) {
  return <span className={`badge ${has ? "badge-green" : "badge-dim"}`}>{has ? "set" : "not set"}</span>;
}


export default function UserDetailPage({ user, errorCount, token, onEdit, onConfigureFlow, onViewLogs, onViewStats, onViewPersonas, onViewCampaigns, onDelete, onBack, onErrorsViewed, onErrorsCleared, onRename, onToggleDebug }: Props) {
  const [showErrors, setShowErrors] = useState(false);
  const isExpired = user.expiresAt ? new Date(user.expiresAt) < new Date() : false;
  const [renaming, setRenaming] = useState(false);
  const [debugOn, setDebugOn] = useState(user.debugEnabled ?? false);
  const [renameInput, setRenameInput] = useState("");
  const [renameError, setRenameError] = useState("");
  const [renameLoading, setRenameLoading] = useState(false);
  const [balance, setBalance] = useState<number | null>(user.balance ?? null);
  const [topUpAmount, setTopUpAmount] = useState("");
  const [topUpNote, setTopUpNote] = useState("");
  const [topUpError, setTopUpError] = useState("");
  const [topUpLoading, setTopUpLoading] = useState(false);
  const [txns, setTxns] = useState<BalanceTransaction[] | null>(null);
  const [txnsLoading, setTxnsLoading] = useState(false);

  const doRename = async () => {
    const name = renameInput.trim();
    if (!name) return;
    setRenameLoading(true);
    setRenameError("");
    try {
      await onRename(name);
      setRenaming(false);
    } catch (err) {
      setRenameError((err as Error).message);
      setRenameLoading(false);
    }
  };

  const doTopUp = async () => {
    const amt = parseFloat(topUpAmount);
    if (!amt || isNaN(amt)) { setTopUpError("Enter a valid amount"); return; }
    setTopUpLoading(true);
    setTopUpError("");
    try {
      const res = await api.topUpBalance(token, user._id, amt, topUpNote || undefined);
      setBalance(res.balance);
      setTopUpAmount("");
      setTopUpNote("");
      if (txns !== null) setTxns(null); // force reload on next expand
    } catch (err) {
      setTopUpError((err as Error).message);
    } finally {
      setTopUpLoading(false);
    }
  };

  const loadTxns = async () => {
    if (txns !== null) { setTxns(null); return; }
    setTxnsLoading(true);
    try {
      const res = await api.getBalance(token, user._id);
      setTxns(res.transactions);
      setBalance(res.balance);
    } finally {
      setTxnsLoading(false);
    }
  };

  return (
    <div className="page">
      <header className="page-header">
        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
          <button className="btn-ghost btn-icon" onClick={onBack} title="Back">← Back</button>
          <div>
            <div className="page-title mono">@{user._id}</div>
            <div className="page-sub">
              {user.isAdmin
                ? <span className="badge badge-purple">admin</span>
                : <span className="badge badge-dim">user</span>}
            </div>
          </div>
        </div>
        <div className="header-actions">
          <button
            className="btn-ghost"
            style={{ position: "relative" }}
            onClick={() => { setShowErrors(true); onErrorsViewed(); }}
          >
            Errors
            {errorCount > 0 && (
              <span className="error-badge">{errorCount > 99 ? "99+" : errorCount}</span>
            )}
          </button>
          <button className="btn-ghost" onClick={onViewLogs}>Logs</button>
          <button className="btn-ghost" onClick={onViewStats}>Stats</button>
          <button className="btn-ghost" onClick={onViewPersonas}>Personas</button>
          <button className="btn-ghost" onClick={onViewCampaigns}>Campaigns</button>
          <button className="btn-ghost" onClick={onConfigureFlow}>Configure Flow</button>
          <button className="btn-ghost" onClick={() => { setRenaming(true); setRenameInput(user._id); }}>Rename</button>
          <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer", fontSize: 13, color: "var(--muted)" }}>
            <span>Debug</span>
            <input type="checkbox" checked={debugOn} onChange={async e => {
              const val = e.target.checked;
              setDebugOn(val);
              await onToggleDebug(val);
            }} />
          </label>
          {debugOn && <span className="badge badge-dim" style={{ fontSize: 11, alignSelf: "center" }}>debug on (use Electron app)</span>}
          <button className="btn-danger-outline" onClick={onDelete}>Delete</button>
          <button className="btn-primary" onClick={onEdit}>Edit</button>
        </div>
      </header>

      <main className="page-main">
        <div className="detail-grid">
          <div className="detail-card">
            <Section title="Account" />
            <Row label="Username"><span className="mono">@{user._id}</span></Row>
            <Row label="Created">{new Date(user.createdAt).toLocaleString()}</Row>
            <Row label="Expires">
              {user.expiresAt
                ? <span className={`badge ${isExpired ? "badge-red" : "badge-yellow"}`}>
                    {isExpired ? "expired " : ""}{new Date(user.expiresAt).toLocaleString()}
                  </span>
                : <span className="badge badge-dim">never</span>}
            </Row>

            <Section title="Balance" />
            <Row label="Current balance">
              <span style={{ fontWeight: 600, color: balance === null ? "var(--muted)" : balance <= 0 ? "var(--red)" : "var(--green, #4caf50)" }}>
                {balance === null ? "unlimited" : `$${balance.toFixed(4)}`}
              </span>
            </Row>
            <Row label="Markup">{user.creditMarkup ?? 2}×</Row>

            <div style={{
              marginTop: 12,
              background: "rgba(255,255,255,.03)",
              border: "1px solid var(--border)",
              borderRadius: 10,
              padding: 14,
            }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: "var(--muted)", textTransform: "uppercase", letterSpacing: ".04em", marginBottom: 10 }}>Adjust Balance</div>
              <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                <div style={{ flex: "0 0 100px" }}>
                  <input
                    type="number"
                    placeholder="$0.00"
                    value={topUpAmount}
                    onChange={e => setTopUpAmount(e.target.value)}
                    style={{ width: "100%", textAlign: "center", fontSize: 14, fontWeight: 600 }}
                  />
                </div>
                <div style={{ flex: 1 }}>
                  <input
                    type="text"
                    placeholder="Note (optional)"
                    value={topUpNote}
                    onChange={e => setTopUpNote(e.target.value)}
                    style={{ width: "100%" }}
                  />
                </div>
                <button className="btn-primary" onClick={doTopUp} disabled={topUpLoading} style={{ whiteSpace: "nowrap" }}>
                  {topUpLoading ? "..." : "Apply"}
                </button>
              </div>
              <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 6 }}>
                Positive = add credit, negative = deduct
              </div>
              {topUpError && <div style={{ color: "var(--red)", fontSize: 12, marginTop: 6 }}>{topUpError}</div>}
            </div>

            <div style={{ marginTop: 8 }}>
              <button className="btn-ghost" onClick={loadTxns} disabled={txnsLoading} style={{ fontSize: 12, padding: "4px 10px" }}>
                {txnsLoading ? "..." : txns !== null ? "Hide history" : "Transaction history"}
              </button>
            </div>
            {txns !== null && (
              <div style={{
                marginTop: 6,
                fontSize: 12,
                maxHeight: 220,
                overflowY: "auto",
                background: "rgba(0,0,0,.15)",
                borderRadius: 8,
                padding: "8px 10px",
              }}>
                <table style={{ width: "100%", borderCollapse: "collapse" }}>
                  <thead>
                    <tr style={{ color: "var(--muted)", fontSize: 11, textTransform: "uppercase", letterSpacing: ".04em" }}>
                      <th style={{ padding: "4px 10px 4px 0", fontWeight: 600, textAlign: "left" }}>Date</th>
                      <th style={{ padding: "4px 10px 4px 0", fontWeight: 600, textAlign: "right" }}>Amount</th>
                      <th style={{ padding: "4px 10px 4px 0", fontWeight: 600, textAlign: "right" }}>Real cost</th>
                      <th style={{ padding: "4px 0", fontWeight: 600, textAlign: "left" }}>Note</th>
                    </tr>
                  </thead>
                  <tbody>
                    {txns.map(t => (
                      <tr key={t._id} style={{ borderTop: "1px solid var(--border)" }}>
                        <td style={{ padding: "5px 10px 5px 0", color: "var(--muted)", whiteSpace: "nowrap" }}>{new Date(t.ts).toLocaleString()}</td>
                        <td style={{ padding: "5px 10px 5px 0", textAlign: "right", fontWeight: 600, color: t.amount > 0 ? "var(--green, #4caf50)" : "var(--red)" }}>
                          {t.amount > 0 ? "+" : ""}{t.amount.toFixed(4)}
                        </td>
                        <td style={{ padding: "5px 10px 5px 0", textAlign: "right", color: "var(--muted)" }}>
                          {t.realCostUsd !== undefined ? `$${t.realCostUsd.toFixed(6)}` : "—"}
                        </td>
                        <td style={{ padding: "5px 0" }}>{t.description}</td>
                      </tr>
                    ))}
                    {txns.length === 0 && <tr><td colSpan={4} style={{ color: "var(--muted)", padding: "8px 0" }}>No transactions yet</td></tr>}
                  </tbody>
                </table>
              </div>
            )}

            <Section title="API Keys" />
            <Row label="Reply generation"><KeyBadge has={user.hasAiKey} /></Row>
            <Row label="Media context (Gemini)">
              <KeyBadge has={user.hasGeminiKey} />
              <span className="mono" style={{ marginLeft: 8, fontSize: 11, color: "var(--muted)" }}>gemini-2.5-flash · $0.30/$2.50 per 1M</span>
            </Row>

            <Section title="Platforms & Handles" />
            <Row label="X / Twitter">
              {user.platforms.x ? <span className="badge badge-green">enabled</span> : <span className="badge badge-dim">disabled</span>}
              {user.xHandle && <span className="mono" style={{ marginLeft: 8 }}>@{user.xHandle}</span>}
            </Row>
            <Row label="Instagram">
              {user.platforms.instagram ? <span className="badge badge-green">enabled</span> : <span className="badge badge-dim">disabled</span>}
              {user.instagramHandle && <span className="mono" style={{ marginLeft: 8 }}>@{user.instagramHandle}</span>}
            </Row>
          </div>

          <div className="detail-card">
            <Section title="AI Settings" />
            <Row label="Provider">{user.aiProvider ?? "anthropic"}</Row>
            <Row label="Reply generation key">{user.hasAiKey ? "configured" : <span style={{ color: "var(--red)" }}>not set</span>}</Row>
            <Row label="Media context key">
              {user.hasGeminiKey ? "configured" : "not set"}
              <span className="mono" style={{ marginLeft: 8, fontSize: 11, color: "var(--muted)" }}>gemini-2.5-flash · $0.30/$2.50 per 1M</span>
            </Row>
            <Row label="Analysis key">
              {user.hasAnalysisKey ? "configured" : "not set"}
              <span className="mono" style={{ marginLeft: 8, fontSize: 11, color: "var(--muted)" }}>claude-opus-4-6</span>
            </Row>
            <Row label="Model"><span className="mono">{user.aiModel || "—"}</span></Row>
            <Row label="Temperature">{user.aiTemperature ?? 0.8}</Row>
            <Row label="Max output tokens">{user.aiMaxOutputTokens ?? 120}</Row>

            <Section title="Behavior" />
            <Row label="Comments / account / day">{user.maxCommentsPerAccountPerDay ?? 10}</Row>
            <Row label="Run interval">{user.commentIntervalMin ?? 45}–{user.commentIntervalMax ?? 90} min</Row>
            <Row label="Engagement checks">{(user.engagementIntervals ?? [60, 1440, 10080]).map(m => m < 60 ? `${m}m` : m < 1440 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`).join(" / ")}</Row>
            <Row label="Headless browser">{user.headlessMode ? "yes" : "no"}</Row>
            <Row label="Live logs in client">{user.showLiveLogsInClient ? "enabled" : "disabled"}</Row>

            <Section title="Keyword search" />
            <Row label="X / Twitter">{user.xSearchEnabled ? "enabled" : "disabled"}</Row>
            <Row label="Instagram">{user.instagramSearchEnabled ? "enabled" : "disabled"}</Row>
          </div>
        </div>

        <div className="detail-accounts-grid">
          <div className="detail-card">
            <Section title="X / Twitter — Accounts" />
            {user.xAccounts.length === 0
              ? <div className="detail-empty">No accounts configured</div>
              : user.xAccounts.map((a) => (
                <div key={a.handle} className="detail-account-row">
                  <span className={`badge ${a.enabled ? "badge-green" : "badge-dim"}`}>{a.enabled ? "on" : "off"}</span>
                  <span className="mono">@{a.handle}</span>
                  {a.instructions.length > 0 && <span className="detail-instructions">{a.instructions.length} instruction{a.instructions.length !== 1 ? "s" : ""}</span>}
                </div>
              ))}
            <Section title="X / Twitter — Keywords" />
            {user.xKeywords.length === 0
              ? <div className="detail-empty">No keywords configured</div>
              : <div className="detail-chips">{user.xKeywords.map((k) => <span key={k.term} className={`badge ${k.enabled ? "badge-dim" : "badge-dim"}`} style={{ opacity: k.enabled ? 1 : 0.4 }}>{k.term}</span>)}</div>}
          </div>
          <div className="detail-card">
            <Section title="Instagram — Accounts" />
            {user.instagramAccounts.length === 0
              ? <div className="detail-empty">No accounts configured</div>
              : user.instagramAccounts.map((a) => (
                <div key={a.handle} className="detail-account-row">
                  <span className={`badge ${a.enabled ? "badge-green" : "badge-dim"}`}>{a.enabled ? "on" : "off"}</span>
                  <span className="mono">@{a.handle}</span>
                  {a.instructions.length > 0 && <span className="detail-instructions">{a.instructions.length} instruction{a.instructions.length !== 1 ? "s" : ""}</span>}
                </div>
              ))}
            <Section title="Instagram — Keywords" />
            {user.instagramKeywords.length === 0
              ? <div className="detail-empty">No keywords configured</div>
              : <div className="detail-chips">{user.instagramKeywords.map((k) => <span key={k.term} className="badge badge-dim" style={{ opacity: k.enabled ? 1 : 0.4 }}>{k.term}</span>)}</div>}
          </div>
        </div>

        <CampaignAiLogs token={token} userId={user._id} />
      </main>

      {showErrors && (
        <ErrorsModal
          token={token}
          userId={user._id}
          onClose={() => setShowErrors(false)}
          onClear={() => { setShowErrors(false); onErrorsCleared(); }}
        />
      )}

      {renaming && (
        <div className="modal-overlay" onClick={e => e.target === e.currentTarget && setRenaming(false)}>
          <div className="modal modal-sm">
            <div className="modal-header"><h2>Rename @{user._id}</h2></div>
            <div className="field" style={{ margin: "16px 0" }}>
              <label>New username</label>
              <input autoFocus value={renameInput} onChange={e => setRenameInput(e.target.value)}
                onKeyDown={e => { if (e.key === "Enter") doRename(); }} placeholder="new username" />
              {renameError && <div className="error" style={{ marginTop: 6 }}>{renameError}</div>}
            </div>
            <div className="modal-footer">
              <button className="btn-ghost" onClick={() => { setRenaming(false); setRenameError(""); }}>Cancel</button>
              <button className="btn-primary" disabled={renameLoading} onClick={doRename}>
                {renameLoading ? "Saving…" : "Rename"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
