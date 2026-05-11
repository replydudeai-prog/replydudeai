import { useState, useEffect, useMemo } from "react";
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend,
  LineChart, Line, ResponsiveContainer,
} from "recharts";
import { api, StatsDetail, UserRow } from "../api";

interface Props { token: string; user: UserRow; onBack: () => void; }

type Platform    = "all" | "x" | "instagram";
type CommentSort = "date" | "type" | "platform" | "source";
type TableSort   = "count" | "lastAt";

const MT_COLOR: Record<string, string> = { text: "#6366f1", image: "#22d3ee", video: "#f59e0b" };
const PLT_LABEL: Record<string, string> = { x: "X", instagram: "Instagram", unknown: "?" };
const LINE_COLORS = ["#6366f1","#22d3ee","#f59e0b","#ec4899","#10b981","#f97316","#8b5cf6","#06b6d4"];

const toDateStr = (d: Date) => d.toISOString().slice(0, 10);
const today = toDateStr(new Date());
const thirtyAgo = toDateStr(new Date(Date.now() - 30 * 86_400_000));

// Pivot timeline rows into recharts-friendly [{date, key1: n, key2: n, ...}]
function pivotTimeline(
  rows: Array<{ date: string; count: number } & Record<string, string | number>>,
  keyField: string,
  keys: string[],
) {
  const map = new Map<string, Record<string, string | number>>();
  for (const r of rows) {
    const k = String(r[keyField]);
    if (!keys.includes(k)) continue;
    if (!map.has(r.date)) map.set(r.date, { date: r.date });
    map.get(r.date)![k] = r.count;
  }
  const result = Array.from(map.values()).sort((a, b) => (a.date as string).localeCompare(b.date as string));
  for (const day of result) for (const k of keys) if (!(k in day)) day[k] = 0;
  return result;
}

function Badge({ children, color }: { children: React.ReactNode; color?: string }) {
  return (
    <span style={{
      display: "inline-block", padding: "1px 7px", borderRadius: 999, fontSize: 11,
      background: color ? `${color}22` : "#ffffff15", color: color ?? "var(--muted)",
      border: `1px solid ${color ? `${color}55` : "#ffffff20"}`,
    }}>{children}</span>
  );
}

function SummaryCard({ label, value, accent, sub }: { label: string; value: string; accent?: string; sub?: string }) {
  return (
    <div style={{ background: "#1a1a2e", borderRadius: 10, padding: "14px 20px", flex: "1 1 0", minWidth: 100 }}>
      <div style={{ fontSize: 10, color: "var(--muted)", textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: 6 }}>{label}</div>
      <div style={{ fontSize: 22, fontWeight: 700, color: accent ?? "var(--fg)", lineHeight: 1 }}>{value}</div>
      {sub && <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 4 }}>{sub}</div>}
    </div>
  );
}

function SortTh({ label, col, current, asc, onSort }: { label: string; col: string; current: string; asc: boolean; onSort: (c: string) => void }) {
  const active = current === col;
  return (
    <th onClick={() => onSort(col)} style={{ cursor: "pointer", userSelect: "none", whiteSpace: "nowrap", color: active ? "var(--fg)" : "var(--muted)" }}>
      {label} {active ? (asc ? "↑" : "↓") : <span style={{ opacity: 0.3 }}>↕</span>}
    </th>
  );
}

const chartTooltipStyle = { background: "#1a1a2e", border: "1px solid #333", borderRadius: 8, fontSize: 12 };
const axisStyle = { fontSize: 11, fill: "#666" };

export default function StatsPage({ token, user, onBack }: Props) {
  const [platform, setPlatform] = useState<Platform>("all");
  const [from, setFrom] = useState(thirtyAgo);
  const [to, setTo]     = useState(today);
  const [allTime, setAllTime] = useState(false);

  const [data, setData]             = useState<StatsDetail | null>(null);
  const [chartData, setChartData]   = useState<StatsDetail | null>(null); // all-time fallback for charts
  const [loading, setLoading]       = useState(true);

  const [accountSort, setAccountSort] = useState<TableSort>("count");
  const [accountAsc, setAccountAsc]   = useState(false);
  const [keywordSort, setKeywordSort] = useState<TableSort>("count");
  const [keywordAsc, setKeywordAsc]   = useState(false);
  const [commentSort, setCommentSort] = useState<CommentSort>("date");
  const [commentAsc, setCommentAsc]   = useState(false);

  useEffect(() => {
    setLoading(true);
    api.getUserStats(token, user._id, platform, allTime ? undefined : from, allTime ? undefined : to)
      .then(d => {
        setData(d);
        setLoading(false);
        if (!allTime && d.dailyActivity.length === 0) {
          // No chart data in range — fetch all-time as fallback for charts
          api.getUserStats(token, user._id, platform).then(setChartData).catch(() => {});
        } else {
          setChartData(d);
        }
      })
      .catch(() => setLoading(false));
  }, [token, user._id, platform, from, to, allTime]);

  const activeCharts    = data?.dailyActivity.length ? data : chartData;
  const chartsAreFallback = !allTime && data !== null && data.dailyActivity.length === 0 && chartData !== null;

  // Sorted tables
  const sortedAccounts = useMemo(() => {
    if (!data) return [];
    return [...data.byAccount].sort((a, b) => {
      const diff = accountSort === "count"
        ? a.count - b.count
        : new Date(a.lastAt).getTime() - new Date(b.lastAt).getTime();
      return accountAsc ? diff : -diff;
    });
  }, [data, accountSort, accountAsc]);

  const sortedKeywords = useMemo(() => {
    if (!data) return [];
    return [...data.byKeyword].sort((a, b) => {
      const diff = keywordSort === "count"
        ? a.count - b.count
        : new Date(a.lastAt).getTime() - new Date(b.lastAt).getTime();
      return keywordAsc ? diff : -diff;
    });
  }, [data, keywordSort, keywordAsc]);

  const sortedComments = useMemo(() => {
    if (!data) return [];
    return [...data.comments].sort((a, b) => {
      let diff = 0;
      if (commentSort === "date")     diff = new Date(a.commentedAt).getTime() - new Date(b.commentedAt).getTime();
      if (commentSort === "type")     diff = a.mediaType.localeCompare(b.mediaType);
      if (commentSort === "platform") diff = a.platform.localeCompare(b.platform);
      if (commentSort === "source")   diff = (a.source ?? "").localeCompare(b.source ?? "");
      return commentAsc ? diff : -diff;
    });
  }, [data, commentSort, commentAsc]);

  const handleSort = (
    col: string,
    current: string, asc: boolean,
    setCol: (c: string) => void, setAsc: (a: boolean) => void,
  ) => {
    if (col === current) setAsc(!asc);
    else { setCol(col); setAsc(false); }
  };

  // Chart data
  const topHandles = useMemo(() => activeCharts?.byAccount.slice(0, 8).map(a => a.handle) ?? [], [activeCharts]);
  const topTerms   = useMemo(() => activeCharts?.byKeyword.slice(0, 8).map(k => k.term)   ?? [], [activeCharts]);

  const acctTimelineData = useMemo(
    () => activeCharts ? pivotTimeline(activeCharts.accountTimeline as never[], "handle", topHandles) : [],
    [activeCharts, topHandles],
  );
  const kwTimelineData = useMemo(
    () => activeCharts ? pivotTimeline(activeCharts.keywordTimeline as never[], "term", topTerms) : [],
    [activeCharts, topTerms],
  );
  const spendTimelineData = useMemo(
    () => activeCharts ? pivotTimeline(activeCharts.spendTimeline as never[], "handle", topHandles) : [],
    [activeCharts, topHandles],
  );
  const mentionPlatforms = useMemo(() => activeCharts ? [...new Set(activeCharts.mentionTimeline.map(r => r.platform))] : [], [activeCharts]);
  const mentionTimelineData = useMemo(
    () => activeCharts ? pivotTimeline(activeCharts.mentionTimeline as never[], "platform", mentionPlatforms) : [],
    [activeCharts, mentionPlatforms],
  );

  const s = data?.summary;
  const total = s?.total ?? 0;

  return (
    <div className="page">
      <header className="page-header">
        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
          <button className="btn-ghost btn-icon" onClick={onBack}>← Back</button>
          <div>
            <div className="page-title mono">@{user._id} — Stats</div>
            <div className="page-sub">Comment &amp; spend analytics</div>
          </div>
        </div>

        <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          {/* Platform filter */}
          <div style={{ display: "flex", gap: 3, background: "#111", borderRadius: 999, padding: "3px 4px" }}>
            {(["all", "x", "instagram"] as Platform[]).map(p => (
              <button key={p} onClick={() => setPlatform(p)} style={{
                padding: "3px 12px", borderRadius: 999, border: "none", fontSize: 12, cursor: "pointer",
                background: platform === p ? "#2a2a4a" : "transparent",
                color: platform === p ? "var(--fg)" : "var(--muted)",
              }}>
                {p === "all" ? "All" : p === "x" ? "X" : "Instagram"}
              </button>
            ))}
          </div>

          {/* Date range */}
          <div style={{ display: "flex", alignItems: "center", gap: 6, background: "#111", borderRadius: 10, padding: "5px 12px" }}>
            <input
              type="date" value={allTime ? "" : from} disabled={allTime}
              onChange={e => { setFrom(e.target.value); setAllTime(false); }}
              style={{ background: "transparent", border: "none", color: allTime ? "var(--muted)" : "var(--fg)", fontSize: 12, outline: "none", cursor: "pointer" }}
            />
            <span style={{ color: "var(--muted)", fontSize: 12 }}>→</span>
            <input
              type="date" value={allTime ? "" : to} disabled={allTime}
              onChange={e => { setTo(e.target.value); setAllTime(false); }}
              style={{ background: "transparent", border: "none", color: allTime ? "var(--muted)" : "var(--fg)", fontSize: 12, outline: "none", cursor: "pointer" }}
            />
            <span style={{ width: 1, height: 16, background: "var(--border)", margin: "0 4px" }} />
            <button onClick={() => setAllTime(a => !a)} style={{
              background: allTime ? "#2a2a4a" : "transparent", border: "none",
              color: allTime ? "var(--fg)" : "var(--muted)", fontSize: 12, cursor: "pointer",
              borderRadius: 6, padding: "2px 8px",
            }}>All time</button>
          </div>
        </div>
      </header>

      <main className="page-main">
        {loading ? (
          <div className="empty">Loading…</div>
        ) : !data ? (
          <div className="empty">Failed to load stats.</div>
        ) : (
          <>
            {/* ── Summary cards ─────────────────────────────────────────────── */}
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 20 }}>
              <SummaryCard label="Total comments"    value={String(total)} />
              <SummaryCard label="Text posts"  value={String(s?.text  ?? 0)} accent="#6366f1"
                sub={total ? `${Math.round(((s?.text  ?? 0)/total)*100)}%` : undefined} />
              <SummaryCard label="Image posts" value={String(s?.image ?? 0)} accent="#22d3ee"
                sub={total ? `${Math.round(((s?.image ?? 0)/total)*100)}%` : undefined} />
              <SummaryCard label="Video posts" value={String(s?.video ?? 0)} accent="#f59e0b"
                sub={total ? `${Math.round(((s?.video ?? 0)/total)*100)}%` : undefined} />
              <SummaryCard label="Accounts targeted" value={String(data.byAccount.length)} />
              <SummaryCard label="Mention replies" value={String(data.byMention.reduce((s, r) => s + r.count, 0))} accent="#fb923c" />
            </div>

            {/* ── Real cost breakdown ──────────────────────────────────────── */}
            {(data as any).costBreakdown && (
              <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginBottom: 16 }}>
                <div className="card" style={{ padding: "10px 16px", flex: "1 1 120px" }}>
                  <div style={{ fontSize: 10, color: "var(--muted)", textTransform: "uppercase", marginBottom: 2 }}>Total real cost</div>
                  <div style={{ fontWeight: 700, fontSize: 16 }}>${((data as any).costBreakdown.total ?? 0).toFixed(4)}</div>
                </div>
                <div className="card" style={{ padding: "10px 16px", flex: "1 1 120px" }}>
                  <div style={{ fontSize: 10, color: "var(--muted)", textTransform: "uppercase", marginBottom: 2 }}>Comment generation</div>
                  <div style={{ fontWeight: 700, fontSize: 16, color: "#22d3ee" }}>${((data as any).costBreakdown.commentGeneration ?? 0).toFixed(4)}</div>
                </div>
                <div className="card" style={{ padding: "10px 16px", flex: "1 1 120px" }}>
                  <div style={{ fontSize: 10, color: "var(--muted)", textTransform: "uppercase", marginBottom: 2 }}>Media analysis</div>
                  <div style={{ fontWeight: 700, fontSize: 16, color: "#f59e0b" }}>${((data as any).costBreakdown.mediaAnalysis ?? 0).toFixed(4)}</div>
                </div>
                <div className="card" style={{ padding: "10px 16px", flex: "1 1 120px" }}>
                  <div style={{ fontSize: 10, color: "var(--muted)", textTransform: "uppercase", marginBottom: 2 }}>Campaign analysis</div>
                  <div style={{ fontWeight: 700, fontSize: 16, color: "#8b5cf6" }}>${((data as any).costBreakdown.campaignAnalysis ?? 0).toFixed(4)}</div>
                </div>
                <div className="card" style={{ padding: "10px 16px", flex: "1 1 120px" }}>
                  <div style={{ fontSize: 10, color: "var(--muted)", textTransform: "uppercase", marginBottom: 2 }}>Campaign creation</div>
                  <div style={{ fontWeight: 700, fontSize: 16, color: "#a78bfa" }}>${((data as any).costBreakdown.campaignCreation ?? 0).toFixed(4)}</div>
                </div>
              </div>
            )}

            {/* ── Daily activity chart ───────────────────────────────────────── */}
            <div className="card" style={{ padding: 20, marginBottom: 16 }}>
              <div style={{ display: "flex", alignItems: "baseline", gap: 10, marginBottom: 16 }}>
                <div style={{ fontSize: 13, fontWeight: 600 }}>Daily activity</div>
                {chartsAreFallback && <span style={{ fontSize: 11, color: "var(--muted)" }}>No data in range — showing all time</span>}
              </div>
              {activeCharts && activeCharts.dailyActivity.length > 0
                ? <ResponsiveContainer width="100%" height={220}>
                    <BarChart data={activeCharts.dailyActivity} margin={{ top: 0, right: 0, left: -20, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#ffffff08" />
                      <XAxis dataKey="date" tick={axisStyle} tickFormatter={d => d.slice(5)} />
                      <YAxis tick={axisStyle} allowDecimals={false} />
                      <Tooltip contentStyle={chartTooltipStyle} />
                      <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12 }} />
                      <Bar dataKey="text"  stackId="a" fill={MT_COLOR.text}  name="Text"  radius={[0,0,0,0]} />
                      <Bar dataKey="image" stackId="a" fill={MT_COLOR.image} name="Image" radius={[0,0,0,0]} />
                      <Bar dataKey="video" stackId="a" fill={MT_COLOR.video} name="Video" radius={[2,2,0,0]} />
                    </BarChart>
                  </ResponsiveContainer>
                : <div className="empty">No activity yet</div>}
            </div>

            {/* ── Account timeline ───────────────────────────────────────────── */}
            <div className="card" style={{ padding: 20, marginBottom: 16 }}>
              <div style={{ display: "flex", alignItems: "baseline", gap: 10, marginBottom: 4 }}>
                <div style={{ fontSize: 13, fontWeight: 600 }}>Accounts over time</div>
                {chartsAreFallback && acctTimelineData.length > 0 && <span style={{ fontSize: 11, color: "var(--muted)" }}>showing all time</span>}
              </div>
              <div style={{ fontSize: 11, color: "var(--muted)", marginBottom: 14 }}>Daily comments per tracked account (top {topHandles.length || "—"})</div>
              {acctTimelineData.length > 0 && topHandles.length > 0
                ? <ResponsiveContainer width="100%" height={220}>
                    <LineChart data={acctTimelineData} margin={{ top: 0, right: 8, left: -20, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#ffffff08" />
                      <XAxis dataKey="date" tick={axisStyle} tickFormatter={d => d.slice(5)} />
                      <YAxis tick={axisStyle} allowDecimals={false} />
                      <Tooltip contentStyle={chartTooltipStyle} />
                      <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12 }} />
                      {topHandles.map((h, i) => (
                        <Line key={h} dataKey={h} stroke={LINE_COLORS[i % LINE_COLORS.length]}
                          dot={false} strokeWidth={2} name={`@${h}`} />
                      ))}
                    </LineChart>
                  </ResponsiveContainer>
                : <div className="empty">No account comment data yet</div>}
            </div>

            {/* ── Spend per account timeline ────────────────────────────────── */}
            <div className="card" style={{ padding: 20, marginBottom: 16 }}>
              <div style={{ display: "flex", alignItems: "baseline", gap: 10, marginBottom: 4 }}>
                <div style={{ fontSize: 13, fontWeight: 600 }}>Spend per account over time</div>
                {chartsAreFallback && spendTimelineData.length > 0 && <span style={{ fontSize: 11, color: "var(--muted)" }}>showing all time</span>}
              </div>
              <div style={{ fontSize: 11, color: "var(--muted)", marginBottom: 14 }}>Daily AI spend ($) per tracked account (top {topHandles.length || "—"})</div>
              {spendTimelineData.length > 0 && topHandles.length > 0
                ? <ResponsiveContainer width="100%" height={220}>
                    <LineChart data={spendTimelineData} margin={{ top: 0, right: 8, left: -10, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#ffffff08" />
                      <XAxis dataKey="date" tick={axisStyle} tickFormatter={d => d.slice(5)} />
                      <YAxis tick={axisStyle} tickFormatter={v => `$${Number(v).toFixed(4)}`} width={64} />
                      <Tooltip contentStyle={chartTooltipStyle} formatter={(v) => [`$${Number(v).toFixed(6)}`, ""]} />
                      <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12 }} />
                      {topHandles.map((h, i) => (
                        <Line key={h} dataKey={h} stroke={LINE_COLORS[i % LINE_COLORS.length]}
                          dot={false} strokeWidth={2} name={`@${h}`} />
                      ))}
                    </LineChart>
                  </ResponsiveContainer>
                : <div className="empty">No spend data yet</div>}
            </div>

            {/* ── Keyword timeline ───────────────────────────────────────────── */}
            <div className="card" style={{ padding: 20, marginBottom: 16 }}>
              <div style={{ display: "flex", alignItems: "baseline", gap: 10, marginBottom: 4 }}>
                <div style={{ fontSize: 13, fontWeight: 600 }}>Keywords over time</div>
                {chartsAreFallback && kwTimelineData.length > 0 && <span style={{ fontSize: 11, color: "var(--muted)" }}>showing all time</span>}
              </div>
              <div style={{ fontSize: 11, color: "var(--muted)", marginBottom: 14 }}>Daily comments per search keyword (top {topTerms.length || "—"})</div>
              {kwTimelineData.length > 0 && topTerms.length > 0
                ? <ResponsiveContainer width="100%" height={220}>
                    <LineChart data={kwTimelineData} margin={{ top: 0, right: 8, left: -20, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#ffffff08" />
                      <XAxis dataKey="date" tick={axisStyle} tickFormatter={d => d.slice(5)} />
                      <YAxis tick={axisStyle} allowDecimals={false} />
                      <Tooltip contentStyle={chartTooltipStyle} />
                      <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12 }} />
                      {topTerms.map((t, i) => (
                        <Line key={t} dataKey={t} stroke={LINE_COLORS[i % LINE_COLORS.length]}
                          dot={false} strokeWidth={2} name={`"${t}"`} />
                      ))}
                    </LineChart>
                  </ResponsiveContainer>
                : <div className="empty">No keyword comment data yet</div>}
            </div>

            {/* ── Accounts + Keywords tables ─────────────────────────────────── */}
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16, marginBottom: 16 }}>
              <div className="card">
                <div style={{ padding: "14px 16px 10px", borderBottom: "1px solid var(--border)", fontWeight: 600, fontSize: 13 }}>
                  Accounts targeted <span style={{ color: "var(--muted)", fontWeight: 400 }}>({data.byAccount.length})</span>
                </div>
                {data.byAccount.length === 0
                  ? <div className="empty">No account comments yet</div>
                  : <table><thead><tr>
                      <th>Handle</th>
                      <th>Platform</th>
                      <SortTh label="Comments" col="count"  current={accountSort} asc={accountAsc} onSort={c => handleSort(c, accountSort, accountAsc, setAccountSort as (s: string) => void, setAccountAsc)} />
                      <SortTh label="Spend"    col="lastAt" current={accountSort} asc={accountAsc} onSort={c => handleSort(c, accountSort, accountAsc, setAccountSort as (s: string) => void, setAccountAsc)} />
                      <SortTh label="Last"     col="lastAt" current={accountSort} asc={accountAsc} onSort={c => handleSort(c, accountSort, accountAsc, setAccountSort as (s: string) => void, setAccountAsc)} />
                    </tr></thead>
                    <tbody>{sortedAccounts.map(a => (
                      <tr key={a.handle}>
                        <td className="mono" style={{ fontSize: 12 }}>@{a.handle}</td>
                        <td><Badge>{PLT_LABEL[a.platform] ?? a.platform}</Badge></td>
                        <td style={{ textAlign: "right", fontWeight: 600 }}>{a.count}</td>
                        <td style={{ textAlign: "right", fontSize: 12, color: "#22d3ee" }}>
                          {a.totalSpendUsd > 0 ? `$${a.totalSpendUsd.toFixed(4)}` : <span className="muted">—</span>}
                        </td>
                        <td className="muted" style={{ fontSize: 11 }}>{new Date(a.lastAt).toLocaleDateString()}</td>
                      </tr>
                    ))}</tbody>
                  </table>}
              </div>

              <div className="card">
                <div style={{ padding: "14px 16px 10px", borderBottom: "1px solid var(--border)", fontWeight: 600, fontSize: 13 }}>
                  Search keywords <span style={{ color: "var(--muted)", fontWeight: 400 }}>({data.byKeyword.length})</span>
                </div>
                {data.byKeyword.length === 0
                  ? <div className="empty">No keyword comments yet</div>
                  : <table><thead><tr>
                      <th>Keyword</th>
                      <th>Platform</th>
                      <SortTh label="Comments" col="count"  current={keywordSort} asc={keywordAsc} onSort={c => handleSort(c, keywordSort, keywordAsc, setKeywordSort as (s: string) => void, setKeywordAsc)} />
                      <th>Spend</th>
                      <SortTh label="Last"     col="lastAt" current={keywordSort} asc={keywordAsc} onSort={c => handleSort(c, keywordSort, keywordAsc, setKeywordSort as (s: string) => void, setKeywordAsc)} />
                    </tr></thead>
                    <tbody>{sortedKeywords.map(k => (
                      <tr key={k.term}>
                        <td style={{ fontSize: 12 }}>{k.term}</td>
                        <td><Badge>{PLT_LABEL[k.platform] ?? k.platform}</Badge></td>
                        <td style={{ textAlign: "right", fontWeight: 600 }}>{k.count}</td>
                        <td style={{ textAlign: "right", fontSize: 12, color: "#22d3ee" }}>
                          {k.totalSpendUsd > 0 ? `$${k.totalSpendUsd.toFixed(4)}` : <span className="muted">—</span>}
                        </td>
                        <td className="muted" style={{ fontSize: 11 }}>{new Date(k.lastAt).toLocaleDateString()}</td>
                      </tr>
                    ))}</tbody>
                  </table>}
              </div>
            </div>

            {/* ── Mentions chart + table ──────────────────────────────────────── */}
            <div className="card" style={{ padding: 20, marginBottom: 16 }}>
              <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 4 }}>Mention replies over time</div>
              <div style={{ fontSize: 11, color: "var(--muted)", marginBottom: 14 }}>Daily replies to unmatched mentions, by platform</div>
              {mentionTimelineData.length > 0
                ? <ResponsiveContainer width="100%" height={200}>
                    <LineChart data={mentionTimelineData} margin={{ top: 0, right: 8, left: -10, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#ffffff08" />
                      <XAxis dataKey="date" tick={axisStyle} tickFormatter={d => d.slice(5)} />
                      <YAxis tick={axisStyle} allowDecimals={false} />
                      <Tooltip contentStyle={chartTooltipStyle} />
                      <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12 }} />
                      {mentionPlatforms.map((p, i) => (
                        <Line key={p} type="monotone" dataKey={p} name={PLT_LABEL[p] ?? p}
                          stroke={LINE_COLORS[i % LINE_COLORS.length]} dot={false} strokeWidth={2} />
                      ))}
                    </LineChart>
                  </ResponsiveContainer>
                : <div className="empty">No mention reply data yet</div>}
            </div>
            <div className="card" style={{ marginBottom: 16 }}>
              <div style={{ padding: "14px 16px 10px", borderBottom: "1px solid var(--border)", fontWeight: 600, fontSize: 13 }}>
                Mention replies <span style={{ color: "var(--muted)", fontWeight: 400 }}>({data.byMention.reduce((s, r) => s + r.count, 0)} total)</span>
                <span style={{ marginLeft: 10, fontSize: 11, fontWeight: 400, color: "var(--muted)" }}>replies to mentions not linked to a tracked account or keyword</span>
              </div>
              {data.byMention.length === 0
                ? <div className="empty">No mention replies yet</div>
                : <table><thead><tr>
                    <th>Platform</th>
                    <th style={{ textAlign: "right" }}>Replies</th>
                    <th>Last replied</th>
                  </tr></thead>
                  <tbody>{data.byMention.map(m => (
                    <tr key={m.platform}>
                      <td><Badge color="#fb923c">{PLT_LABEL[m.platform] ?? m.platform}</Badge></td>
                      <td style={{ textAlign: "right", fontWeight: 600 }}>{m.count}</td>
                      <td className="muted" style={{ fontSize: 11 }}>{new Date(m.lastAt).toLocaleDateString()}</td>
                    </tr>
                  ))}</tbody></table>}
            </div>

            {/* ── Comments history ───────────────────────────────────────────── */}
            <div className="card">
              <div style={{ padding: "14px 16px 10px", borderBottom: "1px solid var(--border)", fontWeight: 600, fontSize: 13 }}>
                Comment history <span style={{ color: "var(--muted)", fontWeight: 400 }}>({data.comments.length}{data.comments.length === 500 ? "+" : ""})</span>
              </div>
              {data.comments.length === 0
                ? <div className="empty">No comments in this range.</div>
                : <table><thead><tr>
                    <th>Post</th>
                    <th>Comment</th>
                    <SortTh label="Date"     col="date"     current={commentSort} asc={commentAsc} onSort={c => handleSort(c, commentSort, commentAsc, setCommentSort as (s: string) => void, setCommentAsc)} />
                    <SortTh label="Type"     col="type"     current={commentSort} asc={commentAsc} onSort={c => handleSort(c, commentSort, commentAsc, setCommentSort as (s: string) => void, setCommentAsc)} />
                    <SortTh label="Platform" col="platform" current={commentSort} asc={commentAsc} onSort={c => handleSort(c, commentSort, commentAsc, setCommentSort as (s: string) => void, setCommentAsc)} />
                    <SortTh label="Source"   col="source"   current={commentSort} asc={commentAsc} onSort={c => handleSort(c, commentSort, commentAsc, setCommentSort as (s: string) => void, setCommentAsc)} />
                    <th>Target</th>
                  </tr></thead>
                  <tbody>{sortedComments.map((c, i) => (
                    <tr key={i}>
                      <td style={{ maxWidth: 180 }}>
                        {c.postUrl
                          ? <a href={c.postUrl} target="_blank" rel="noreferrer"
                              style={{ color: "#60a5fa", fontSize: 11, wordBreak: "break-all" }}>
                              {c.postUrl.replace(/^https?:\/\/(www\.)?/, "").slice(0, 38)}{c.postUrl.length > 52 ? "…" : ""}
                            </a>
                          : <span className="muted">—</span>}
                      </td>
                      <td style={{ maxWidth: 260, fontSize: 12 }}>
                        <span title={c.commentText ?? ""} style={{ display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 260 }}>
                          {c.commentText ?? <span className="muted">—</span>}
                        </span>
                      </td>
                      <td className="muted" style={{ fontSize: 11, whiteSpace: "nowrap" }}>
                        {new Date(c.commentedAt).toLocaleString(undefined, { month:"short", day:"numeric", hour:"2-digit", minute:"2-digit" })}
                      </td>
                      <td>
                        <span style={{ display:"inline-block", width:8, height:8, borderRadius:2, background: MT_COLOR[c.mediaType] ?? "#888", marginRight:5 }} />
                        <span style={{ fontSize:11, color:"var(--muted)" }}>{c.mediaType}</span>
                      </td>
                      <td><Badge>{PLT_LABEL[c.platform] ?? c.platform}</Badge></td>
                      <td><Badge color={c.source === "account" ? "#22d3ee" : c.source === "search" ? "#a78bfa" : c.source === "mention" ? "#fb923c" : undefined}>{c.source ?? "—"}</Badge></td>
                      <td style={{ fontSize:11, color:"var(--muted)" }}>
                        {c.accountHandle ? `@${c.accountHandle}` : c.searchTerm ? `"${c.searchTerm}"` : "—"}
                      </td>
                    </tr>
                  ))}</tbody>
                </table>}
            </div>
          </>
        )}
      </main>
    </div>
  );
}
