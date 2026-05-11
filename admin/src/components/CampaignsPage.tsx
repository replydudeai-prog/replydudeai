import { useState, useEffect, useCallback } from "react";
import { api, Campaign, FlowStep, FlowStepType, Persona, UserRow } from "../api";

type CampaignStats = Awaited<ReturnType<typeof api.getCampaignStats>>;

interface Props {
  token: string;
  user: UserRow;
  onBack: () => void;
}

const STATUS_BADGE: Record<Campaign["status"], string> = {
  active:  "badge-green",
  paused:  "badge-yellow",
  draft:   "badge-dim",
};

export default function CampaignsPage({ token, user, onBack }: Props) {
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [personas, setPersonas] = useState<Persona[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<Campaign | null>(null);
  const [creating, setCreating] = useState(false);
  const [expandedStats, setExpandedStats] = useState<string | null>(null);
  const [statsCache, setStatsCache] = useState<Record<string, CampaignStats>>({});

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [cs, ps] = await Promise.all([
        api.listCampaigns(token, user._id),
        api.listPersonas(token, user._id),
      ]);
      setCampaigns(cs);
      setPersonas(ps);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [token, user._id]);

  useEffect(() => { load(); }, [load]);

  const setStatus = async (c: Campaign, status: Campaign["status"]) => {
    await api.updateCampaign(token, user._id, c._id, { status });
    await load();
  };

  const toggleStats = async (id: string) => {
    if (expandedStats === id) { setExpandedStats(null); return; }
    setExpandedStats(id);
    if (!statsCache[id]) {
      const stats = await api.getCampaignStats(token, user._id, id);
      setStatsCache(prev => ({ ...prev, [id]: stats }));
    }
  };

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <button className="btn-ghost" onClick={onBack} style={{ marginBottom: 4 }}>← Back</button>
          <div className="page-title">Campaigns</div>
          <div className="page-sub">@{user._id}</div>
        </div>
        <button className="btn-primary" onClick={() => setCreating(true)}>+ New campaign</button>
      </header>
      <main className="page-main">
        {error && <div className="error banner">{error}</div>}
        {loading ? (
          <div className="empty">Loading…</div>
        ) : campaigns.length === 0 ? (
          <div className="empty">No campaigns yet.</div>
        ) : (
          <div className="card">
            {campaigns.map(c => (
              <div key={c._id} style={{ padding: "16px 0", borderBottom: "1px solid var(--border)" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8 }}>
                  <span style={{ fontWeight: 600, flex: 1 }}>{c.name}</span>
                  <span className={`badge ${STATUS_BADGE[c.status]}`}>{c.status}</span>
                  {c.status !== "active" && (
                    <button className="btn-ghost" style={{ fontSize: 12, padding: "4px 10px" }} onClick={() => setStatus(c, "active")}>Activate</button>
                  )}
                  {c.status === "active" && (
                    <button className="btn-ghost" style={{ fontSize: 12, padding: "4px 10px" }} onClick={() => setStatus(c, "paused")}>Pause</button>
                  )}
                  <button className="btn-ghost" style={{ fontSize: 12, padding: "4px 10px" }} onClick={() => toggleStats(c._id)}>
                    {expandedStats === c._id ? "Hide stats" : "Stats"}
                  </button>
                  <button className="btn-ghost" style={{ fontSize: 12, padding: "4px 10px" }} onClick={() => setEditing(c)}>Edit</button>
                  <button className="btn-danger" style={{ fontSize: 12, padding: "4px 10px" }} onClick={async () => {
                    if (!confirm(`Delete campaign "${c.name}"?`)) return;
                    await api.deleteCampaign(token, user._id, c._id);
                    await load();
                  }}>Delete</button>
                </div>
                <div style={{ fontSize: 12, color: "var(--muted)", display: "flex", gap: 16, flexWrap: "wrap" }}>
                  <span>Persona: <strong>{c.personaName ?? c.personaId}</strong></span>
                  {c.xAccounts.length > 0 && <span>X accounts: {c.xAccounts.length}</span>}
                  {c.instagramAccounts.length > 0 && <span>IG accounts: {c.instagramAccounts.length}</span>}
                  {c.xKeywords.length > 0 && <span>X keywords: {c.xKeywords.length}</span>}
                  {c.instagramKeywords.length > 0 && <span>IG keywords: {c.instagramKeywords.length}</span>}
                  <span>Flow: {c.flow.length} step{c.flow.length !== 1 ? "s" : ""}</span>
                </div>
                {c.flow.length > 0 && (
                  <div style={{ marginTop: 8, display: "flex", gap: 6, flexWrap: "wrap" }}>
                    {c.flow.map((s, i) => (
                      <span key={i} className="badge badge-dim" style={{ fontSize: 11 }}>
                        {s.type}{s.count != null ? `×${s.count}` : s.durationSecMin != null ? ` ${s.durationSecMin}–${s.durationSecMax ?? s.durationSecMin}s` : ""}
                      </span>
                    ))}
                  </div>
                )}
                {expandedStats === c._id && (
                  <CampaignStatsPanel stats={statsCache[c._id] ?? null} />
                )}
              </div>
            ))}
          </div>
        )}
      </main>

      {(creating || editing) && (
        <CampaignModal
          initial={editing ?? null}
          user={user}
          personas={personas}
          onSave={async (data) => {
            if (editing) {
              await api.updateCampaign(token, user._id, editing._id, data);
            } else {
              await api.createCampaign(token, user._id, {
                name: data.name ?? "",
                personaId: data.personaId ?? "",
                status: "draft",
                xAccounts: data.xAccounts ?? [],
                instagramAccounts: data.instagramAccounts ?? [],
                xKeywords: data.xKeywords ?? [],
                instagramKeywords: data.instagramKeywords ?? [],
                flow: data.flow ?? [],
              });
            }
            setCreating(false);
            setEditing(null);
            await load();
          }}
          onClose={() => { setCreating(false); setEditing(null); }}
        />
      )}
    </div>
  );
}

// ── Campaign Modal ─────────────────────────────────────────────────────────────

type CampaignInput = Omit<Campaign, "_id" | "userId" | "createdAt" | "updatedAt" | "personaName">;

function CampaignModal({ initial, user, personas, onSave, onClose }: {
  initial: Campaign | null;
  user: UserRow;
  personas: Persona[];
  onSave: (data: Partial<CampaignInput>) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [personaId, setPersonaId] = useState(initial?.personaId ?? "");
  const [xAccounts, setXAccounts] = useState<string[]>(initial?.xAccounts ?? []);
  const [instagramAccounts, setInstagramAccounts] = useState<string[]>(initial?.instagramAccounts ?? []);
  const [xKeywords, setXKeywords] = useState<string[]>(initial?.xKeywords ?? []);
  const [instagramKeywords, setInstagramKeywords] = useState<string[]>(initial?.instagramKeywords ?? []);
  const [flow, setFlow] = useState<FlowStep[]>(initial?.flow ?? []);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");

  const allXAccounts = (user.xAccounts ?? []).map(a => a.handle);
  const allIgAccounts = (user.instagramAccounts ?? []).map(a => a.handle);
  const allXKeywords = (user.xKeywords ?? []).map(k => k.term);
  const allIgKeywords = (user.instagramKeywords ?? []).map(k => k.term);

  const save = async () => {
    if (!name.trim()) { setErr("Name is required"); return; }
    if (!personaId) { setErr("Select a persona"); return; }
    // Validate flow: no two consecutive same type
    for (let i = 1; i < flow.length; i++) {
      if (flow[i].type === flow[i - 1].type) {
        setErr(`Flow error: two consecutive "${flow[i].type}" steps at positions ${i} and ${i + 1}`);
        return;
      }
    }
    setSaving(true);
    setErr("");
    try {
      await onSave({ name: name.trim(), personaId, xAccounts, instagramAccounts, xKeywords, instagramKeywords, flow });
    } catch (e) {
      setErr((e as Error).message);
      setSaving(false);
    }
  };

  const addFlowStep = (type: FlowStepType) => {
    // Prevent two consecutive same type
    const last = flow[flow.length - 1];
    if (last?.type === type) return;
    const step: FlowStep = type === "scroll"
      ? { type, durationSecMin: 60, durationSecMax: 120 }
      : { type, count: type === "mentions" ? 5 : 1 };
    setFlow(prev => [...prev, step]);
  };

  const removeFlowStep = (i: number) => setFlow(prev => prev.filter((_, idx) => idx !== i));

  const moveStep = (i: number, dir: -1 | 1) => {
    const next = i + dir;
    if (next < 0 || next >= flow.length) return;
    const arr = [...flow];
    [arr[i], arr[next]] = [arr[next], arr[i]];
    // Check consecutive after swap
    let valid = true;
    for (let j = 1; j < arr.length; j++) {
      if (arr[j].type === arr[j - 1].type) { valid = false; break; }
    }
    if (valid) setFlow(arr);
  };

  const updateStep = (i: number, updates: Partial<FlowStep>) => {
    setFlow(prev => prev.map((s, idx) => idx === i ? { ...s, ...updates } : s));
  };

  const toggleItem = (list: string[], setList: (v: string[]) => void, item: string) => {
    setList(list.includes(item) ? list.filter(x => x !== item) : [...list, item]);
  };

  const allowedNextTypes = (): FlowStepType[] => {
    const last = flow[flow.length - 1]?.type;
    return (["scroll", "account", "keyword", "mentions"] as FlowStepType[]).filter(t => t !== last);
  };

  return (
    <div className="modal-overlay" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="modal" style={{ maxWidth: 680, maxHeight: "90vh", overflowY: "auto" }}>
        <div className="modal-header">
          <h2>{initial ? "Edit campaign" : "New campaign"}</h2>
        </div>

        {/* Name */}
        <div className="form-group">
          <label className="form-label">Campaign name</label>
          <input className="form-input" value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Crypto Q1" />
        </div>

        {/* Persona */}
        <div className="form-group" style={{ marginTop: 16 }}>
          <label className="form-label">Persona</label>
          {personas.length === 0 ? (
            <div style={{ fontSize: 13, color: "var(--muted)" }}>No personas yet — create one first.</div>
          ) : (
            <select className="form-input" value={personaId} onChange={e => setPersonaId(e.target.value)}>
              <option value="">— select —</option>
              {personas.map(p => <option key={p._id} value={p._id}>{p.name}</option>)}
            </select>
          )}
        </div>

        {/* X Accounts */}
        {allXAccounts.length > 0 && (
          <div className="form-group" style={{ marginTop: 16 }}>
            <label className="form-label">X accounts</label>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {allXAccounts.map(h => (
                <button
                  key={h} type="button"
                  className={`badge ${xAccounts.includes(h) ? "badge-green" : "badge-dim"}`}
                  style={{ cursor: "pointer", border: "1px solid var(--border)", background: "transparent" }}
                  onClick={() => toggleItem(xAccounts, setXAccounts, h)}
                >{h}</button>
              ))}
            </div>
          </div>
        )}

        {/* IG Accounts */}
        {allIgAccounts.length > 0 && (
          <div className="form-group" style={{ marginTop: 16 }}>
            <label className="form-label">Instagram accounts</label>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {allIgAccounts.map(h => (
                <button
                  key={h} type="button"
                  className={`badge ${instagramAccounts.includes(h) ? "badge-green" : "badge-dim"}`}
                  style={{ cursor: "pointer", border: "1px solid var(--border)", background: "transparent" }}
                  onClick={() => toggleItem(instagramAccounts, setInstagramAccounts, h)}
                >{h}</button>
              ))}
            </div>
          </div>
        )}

        {/* X Keywords */}
        {allXKeywords.length > 0 && (
          <div className="form-group" style={{ marginTop: 16 }}>
            <label className="form-label">X keywords</label>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {allXKeywords.map(t => (
                <button
                  key={t} type="button"
                  className={`badge ${xKeywords.includes(t) ? "badge-green" : "badge-dim"}`}
                  style={{ cursor: "pointer", border: "1px solid var(--border)", background: "transparent" }}
                  onClick={() => toggleItem(xKeywords, setXKeywords, t)}
                >{t}</button>
              ))}
            </div>
          </div>
        )}

        {/* IG Keywords */}
        {allIgKeywords.length > 0 && (
          <div className="form-group" style={{ marginTop: 16 }}>
            <label className="form-label">Instagram keywords</label>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {allIgKeywords.map(t => (
                <button
                  key={t} type="button"
                  className={`badge ${instagramKeywords.includes(t) ? "badge-green" : "badge-dim"}`}
                  style={{ cursor: "pointer", border: "1px solid var(--border)", background: "transparent" }}
                  onClick={() => toggleItem(instagramKeywords, setInstagramKeywords, t)}
                >{t}</button>
              ))}
            </div>
          </div>
        )}

        {/* Flow builder */}
        <div className="form-group" style={{ marginTop: 20 }}>
          <label className="form-label">Flow</label>
          <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 8 }}>
            Build the order of actions. No two consecutive steps of the same type.
          </div>

          {flow.length === 0 && <div style={{ fontSize: 13, color: "var(--muted)", marginBottom: 8 }}>No steps yet — add one below.</div>}

          {flow.map((step, i) => (
            <div key={i} style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6, padding: "8px 10px", background: "var(--surface-2, #1a1a2e)", borderRadius: 6 }}>
              <span style={{ fontSize: 12, color: "var(--muted)", width: 18 }}>{i + 1}.</span>
              <span style={{ fontSize: 13, fontWeight: 600, minWidth: 70 }}>{step.type}</span>
              {step.type === "scroll" ? (
                <span style={{ fontSize: 12, display: "flex", alignItems: "center", gap: 4 }}>
                  <input type="number" min={10} max={600} value={step.durationSecMin ?? 60}
                    onChange={e => updateStep(i, { durationSecMin: Number(e.target.value) })}
                    style={{ width: 54 }} className="form-input" />
                  –
                  <input type="number" min={10} max={600} value={step.durationSecMax ?? 120}
                    onChange={e => updateStep(i, { durationSecMax: Number(e.target.value) })}
                    style={{ width: 54 }} className="form-input" />
                  s
                </span>
              ) : (
                <label style={{ fontSize: 12, display: "flex", alignItems: "center", gap: 4 }}>
                  count:
                  <input type="number" min={1} max={20} value={step.count ?? 1}
                    onChange={e => updateStep(i, { count: Number(e.target.value) })}
                    style={{ width: 54 }} className="form-input" />
                </label>
              )}
              <div style={{ marginLeft: "auto", display: "flex", gap: 4 }}>
                <button className="btn-ghost" style={{ padding: "3px 7px", fontSize: 12 }} onClick={() => moveStep(i, -1)} disabled={i === 0}>↑</button>
                <button className="btn-ghost" style={{ padding: "3px 7px", fontSize: 12 }} onClick={() => moveStep(i, 1)} disabled={i === flow.length - 1}>↓</button>
                <button className="btn-danger" style={{ padding: "3px 7px", fontSize: 12 }} onClick={() => removeFlowStep(i)}>×</button>
              </div>
            </div>
          ))}

          {/* Add step buttons */}
          <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
            {(["scroll", "account", "keyword", "mentions"] as FlowStepType[]).map(type => {
              const allowed = allowedNextTypes().includes(type);
              return (
                <button
                  key={type} className="btn-ghost"
                  style={{ fontSize: 12, padding: "4px 12px", opacity: allowed ? 1 : 0.35 }}
                  disabled={!allowed}
                  onClick={() => addFlowStep(type)}
                >+ {type}</button>
              );
            })}
          </div>
        </div>

        {err && <div className="error" style={{ marginTop: 12 }}>{err}</div>}
        <div className="modal-footer" style={{ marginTop: 20 }}>
          <button className="btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn-primary" disabled={saving} onClick={save}>{saving ? "Saving…" : "Save"}</button>
        </div>
      </div>
    </div>
  );
}

// ── Campaign Stats Panel ───────────────────────────────────────────────────────

function PlatformTotalsBlock({ platform, t }: { platform: string; t: CampaignStats["byPlatformTotals"][string] }) {
  const isX = platform === "x";
  return (
    <div style={{ marginBottom: 12 }}>
      <div style={{ fontSize: 11, fontWeight: 600, color: "var(--muted)", marginBottom: 6, textTransform: "uppercase" }}>{platform === "x" ? "X / Twitter" : "Instagram"}</div>
      <div style={{ display: "flex", gap: 18, flexWrap: "wrap" }}>
        <StatBox label="Comments" value={t.comments} tooltip="Total comments posted by the bot on this platform" />
        <StatBox label="Comment likes" value={t.commentLikes} tooltip="Total likes received on our comments (best available check per comment)" />
        {isX && <StatBox label="Comment reposts" value={t.commentReposts} tooltip="Total reposts/retweets of our comments" />}
        <StatBox label="Comment replies" value={t.commentReplies ?? 0} tooltip="Total replies received on our comments" />
        {isX && <StatBox label="Impressions" value={t.commentViews ?? 0} tooltip="Total impressions/views on our comments" />}
      </div>
    </div>
  );
}

function StatBox({ label, value, tooltip }: { label: string; value: number; tooltip?: string }) {
  return (
    <div style={{ textAlign: "center", minWidth: 60 }}>
      <div style={{ fontSize: 20, fontWeight: 700 }}>{value}</div>
      <div style={{ fontSize: 10, color: "var(--muted)" }}>
        {label}
        {tooltip && <span title={tooltip} style={{ cursor: "help", opacity: 0.5, fontSize: 9, marginLeft: 2 }}>ⓘ</span>}
      </div>
    </div>
  );
}

function CommentEngagementRow({ eng, platform }: { eng: CampaignStats["comments"][number]["engagement"]; platform: string | null }) {
  const isX = platform === "x";
  const intervals = Object.keys(eng);
  if (!intervals.length) return null;
  return (
    <div style={{ marginTop: 4, display: "flex", gap: 10, flexWrap: "wrap" }}>
      {intervals.map(t => {
        const e = eng[t];
        if (!e) return <span key={t} style={{ fontSize: 10, color: "var(--muted)" }}>{t}: pending</span>;
        return (
          <span key={t} style={{ fontSize: 10, color: "var(--muted)", display: "flex", gap: 6, alignItems: "center" }}>
            <span style={{ fontWeight: 600, color: "var(--text)" }}>{t}</span>
            {e.commentFound
              ? <>♥{e.commentLikes}{isX && e.commentReposts > 0 ? ` ↺${e.commentReposts}` : ""}{e.commentReplies > 0 ? ` 💬${e.commentReplies}` : ""}{isX && e.commentViews > 0 ? ` 👁${e.commentViews}` : ""}</>
              : <span style={{ color: "#e55" }}>not found</span>
            }
          </span>
        );
      })}
    </div>
  );
}

function CampaignStatsPanel({ stats }: { stats: CampaignStats | null }) {
  if (!stats) return <div style={{ marginTop: 12, fontSize: 13, color: "var(--muted)" }}>Loading stats…</div>;

  const topAccounts = Object.entries(stats.byAccount).sort((a, b) => b[1] - a[1]).slice(0, 5);
  const topKeywords = Object.entries(stats.byKeyword).sort((a, b) => b[1] - a[1]).slice(0, 5);
  const days = Object.entries(stats.byDay).sort((a, b) => a[0].localeCompare(b[0])).slice(-7);

  return (
    <div style={{ marginTop: 14, padding: 14, background: "var(--surface-2, #13131f)", borderRadius: 8, fontSize: 13 }}>

      {/* Real cost summary */}
      <div style={{ display: "flex", gap: 16, marginBottom: 14, fontSize: 12 }}>
        <div style={{ padding: "8px 14px", background: "rgba(255,255,255,.04)", border: "1px solid rgba(255,255,255,.08)", borderRadius: 8 }}>
          <div style={{ fontSize: 10, color: "var(--muted)", textTransform: "uppercase", marginBottom: 2 }}>Total real cost</div>
          <div style={{ fontWeight: 700 }}>${(((stats as any).realCostUsd ?? 0) + ((stats as any).analysisRealCostUsd ?? 0)).toFixed(4)}</div>
        </div>
        <div style={{ padding: "8px 14px", background: "rgba(34,211,238,.08)", border: "1px solid rgba(34,211,238,.2)", borderRadius: 8 }}>
          <div style={{ fontSize: 10, color: "var(--muted)", textTransform: "uppercase", marginBottom: 2 }}>Comment API cost</div>
          <div style={{ fontWeight: 700, color: "#22d3ee" }}>${((stats as any).realCostUsd ?? 0).toFixed(4)}</div>
        </div>
        <div style={{ padding: "8px 14px", background: "rgba(139,92,246,.08)", border: "1px solid rgba(139,92,246,.2)", borderRadius: 8 }}>
          <div style={{ fontSize: 10, color: "var(--muted)", textTransform: "uppercase", marginBottom: 2 }}>Analysis API cost</div>
          <div style={{ fontWeight: 700, color: "#8b5cf6" }}>${((stats as any).analysisRealCostUsd ?? 0).toFixed(4)}</div>
        </div>
      </div>

      {/* Per-platform totals */}
      {Object.keys(stats.byPlatformTotals ?? {}).length > 0
        ? Object.entries(stats.byPlatformTotals).map(([p, t]) => <PlatformTotalsBlock key={p} platform={p} t={t} />)
        : <div style={{ fontSize: 13, color: "var(--muted)", marginBottom: 12 }}>{stats.total} comment{stats.total !== 1 ? "s" : ""} total — no engagement data yet</div>
      }

      {/* Secondary breakdowns */}
      <div style={{ display: "flex", gap: 24, flexWrap: "wrap", marginBottom: 14 }}>
        {topAccounts.length > 0 && (
          <div style={{ minWidth: 140 }}>
            <div style={{ fontSize: 11, fontWeight: 600, color: "var(--muted)", marginBottom: 6, textTransform: "uppercase" }}>Top accounts</div>
            {topAccounts.map(([h, n]) => (
              <div key={h} style={{ display: "flex", justifyContent: "space-between", gap: 12, marginBottom: 3 }}>
                <span>@{h}</span><span style={{ color: "var(--muted)" }}>{n}</span>
              </div>
            ))}
          </div>
        )}
        {topKeywords.length > 0 && (
          <div style={{ minWidth: 140 }}>
            <div style={{ fontSize: 11, fontWeight: 600, color: "var(--muted)", marginBottom: 6, textTransform: "uppercase" }}>Top keywords</div>
            {topKeywords.map(([t, n]) => (
              <div key={t} style={{ display: "flex", justifyContent: "space-between", gap: 12, marginBottom: 3 }}>
                <span>{t}</span><span style={{ color: "var(--muted)" }}>{n}</span>
              </div>
            ))}
          </div>
        )}
        {days.length > 0 && (
          <div style={{ minWidth: 160 }}>
            <div style={{ fontSize: 11, fontWeight: 600, color: "var(--muted)", marginBottom: 6, textTransform: "uppercase" }}>Daily (last 7d)</div>
            {days.map(([d, n]) => (
              <div key={d} style={{ display: "flex", justifyContent: "space-between", gap: 12, marginBottom: 3 }}>
                <span style={{ color: "var(--muted)" }}>{d.slice(5)}</span><span>{n}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Engagement interval averages */}
      {(Object.keys(stats.engagement ?? {}).length > 0 || stats.engagementPending > 0) && (
        <div style={{ marginBottom: 14 }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: "var(--muted)", marginBottom: 6, textTransform: "uppercase" }}>
            Avg engagement by interval{stats.engagementPending > 0 ? ` — ${stats.engagementPending} pending` : ""}
          </div>
          {Object.keys(stats.engagement ?? {}).length > 0 ? (
            <table style={{ borderCollapse: "collapse", fontSize: 12 }}>
              <thead>
                <tr style={{ color: "var(--muted)", fontSize: 11 }}>
                  <th style={{ padding: "2px 14px 2px 0", fontWeight: "normal", textAlign: "left" }}>Interval</th>
                  <th style={{ padding: "2px 14px 2px 0", fontWeight: "normal", textAlign: "right" }}>Checks</th>
                  <th style={{ padding: "2px 14px 2px 0", fontWeight: "normal", textAlign: "right" }}>Found</th>
                  <th style={{ padding: "2px 14px 2px 0", fontWeight: "normal", textAlign: "right" }}>Avg ♥ cmt</th>
                  <th style={{ padding: "2px 14px 2px 0", fontWeight: "normal", textAlign: "right" }}>Avg 💬 cmt</th>
                  <th style={{ padding: "2px 0", fontWeight: "normal", textAlign: "right" }}>Avg 👁 cmt</th>
                </tr>
              </thead>
              <tbody>
                {Object.keys(stats.engagement).filter(t => stats.engagement[t]).map(t => {
                  const e = stats.engagement[t];
                  return (
                    <tr key={t}>
                      <td style={{ padding: "3px 14px 3px 0", color: "var(--muted)" }}>{t}</td>
                      <td style={{ padding: "3px 14px 3px 0", textAlign: "right" }}>{e.checks}</td>
                      <td style={{ padding: "3px 14px 3px 0", textAlign: "right" }}>{e.commentFoundPct}%</td>
                      <td style={{ padding: "3px 14px 3px 0", textAlign: "right" }}>{e.avgCommentLikes}</td>
                      <td style={{ padding: "3px 14px 3px 0", textAlign: "right" }}>{e.avgCommentReplies ?? 0}</td>
                      <td style={{ padding: "3px 0", textAlign: "right" }}>{e.avgCommentViews ?? 0}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <div style={{ fontSize: 12, color: "var(--muted)" }}>No completed checks yet.</div>
          )}
        </div>
      )}

      {/* Per-comment list with individual engagement */}
      {stats.comments.length > 0 && (
        <details>
          <summary style={{ cursor: "pointer", fontSize: 12, color: "var(--muted)", userSelect: "none" }}>
            All comments ({stats.comments.length})
          </summary>
          <div style={{ marginTop: 8, maxHeight: 360, overflowY: "auto" }}>
            {stats.comments.map((r, i) => (
              <div key={i} style={{ padding: "8px 0", borderBottom: "1px solid var(--border)", fontSize: 12 }}>
                <div style={{ display: "flex", gap: 8, marginBottom: 3, flexWrap: "wrap", alignItems: "center" }}>
                  <span style={{ color: "var(--muted)" }}>{new Date(r.commentedAt).toLocaleString()}</span>
                  {r.platform && <span className="badge badge-dim" style={{ fontSize: 10 }}>{r.platform}</span>}
                  {r.source && <span className="badge badge-dim" style={{ fontSize: 10 }}>{r.source}</span>}
                  {r.accountHandle && <span style={{ color: "var(--muted)" }}>@{r.accountHandle}</span>}
                  {r.searchTerm && <span style={{ color: "var(--muted)" }}>"{r.searchTerm}"</span>}
                </div>
                {r.commentText && <div style={{ marginBottom: 2 }}>{r.commentText.slice(0, 200)}{r.commentText.length > 200 ? "…" : ""}</div>}
                {r.postUrl && <a href={r.postUrl} target="_blank" rel="noreferrer" style={{ color: "var(--muted)", fontSize: 11, display: "block", marginBottom: 2 }}>{r.postUrl.slice(0, 70)}{r.postUrl.length > 70 ? "…" : ""}</a>}
                <CommentEngagementRow eng={r.engagement} platform={r.platform} />
              </div>
            ))}
          </div>
        </details>
      )}

      {stats.total === 0 && (
        <div style={{ color: "var(--muted)", fontSize: 13 }}>No comments recorded for this campaign yet.</div>
      )}
    </div>
  );
}
