import { useState, useEffect, useCallback, useRef } from "react";
import { api } from "../api";
import type { UserRow } from "../api";
import PayloadViewer from "./PayloadViewer";

interface LogEntry {
  _id: string;
  userId: string;
  ts: string;
  level: "info" | "warn" | "error";
  platform: string;
  context: string;
  message: string;
  payload?: unknown;
}

interface Props {
  token: string;
  user: UserRow;
  onBack: () => void;
}

const LEVEL_COLOR: Record<string, string> = {
  info:  "var(--fg)",
  warn:  "#f59e0b",
  error: "var(--red)",
};

const PLATFORM_BADGE: Record<string, string> = {
  x:         "badge-dim",
  instagram: "badge-purple",
  system:    "badge-yellow",
  ai:        "badge-green",
};

const CONTEXT_BADGE: Record<string, string> = {
  mentions: "badge-dim",
  account:  "badge-green",
  search:   "badge-dim",
  scroll:   "badge-dim",
  session:  "badge-yellow",
  auth:     "badge-purple",
  ai:       "badge-green",
};

export default function LogsPage({ token, user, onBack }: Props) {
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [clearing, setClearing] = useState(false);
  const [err, setErr] = useState("");
  const [levelFilter, setLevelFilter] = useState<"all" | "info" | "warn" | "error">("all");
  const [platformFilter, setPlatformFilter] = useState<"all" | "x" | "instagram" | "system" | "ai">("all");
  const [payload, setPayload] = useState<unknown>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    setErr("");
    setLoading(true);
    try {
      const data = await api.listLogs(token, user._id, 500);
      setLogs(data.logs.reverse() as LogEntry[]);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [token, user._id]);

  useEffect(() => { load(); }, [load]);

  // Live tail via WebSocket
  useEffect(() => {
    const base = import.meta.env.VITE_BACKEND_URL ?? window.location.origin;
    const wsUrl = base.replace(/^http/, "ws") + "/ws";
    let ws: WebSocket;
    let dead = false;
    const connect = () => {
      ws = new WebSocket(wsUrl);
      ws.onopen = () => ws.send(JSON.stringify({ userId: user._id }));
      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data as string) as { event: string; userId?: string; data?: LogEntry };
          if (msg.event === "activity-log" && msg.userId === user._id && msg.data) {
            setLogs(prev => [...prev, msg.data!]);
          }
        } catch { /* ignore */ }
      };
      ws.onclose = () => { if (!dead) setTimeout(connect, 3000); };
      ws.onerror = () => ws.close();
    };
    connect();
    return () => { dead = true; ws?.close(); };
  }, [user._id]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView();
  }, [logs]);

  const visible = logs.filter(l =>
    (levelFilter === "all" || l.level === levelFilter) &&
    (platformFilter === "all" || l.platform === platformFilter)
  );

  return (
    <div className="page">
      <header className="page-header">
        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
          <button className="btn-ghost btn-icon" onClick={onBack}>← Back</button>
          <div>
            <div className="page-title mono">@{user._id} — Logs</div>
            <div className="page-sub">{visible.length} / {logs.length} entries</div>
          </div>
        </div>
        <div className="header-actions">
          <button className="btn-sm" onClick={load}>Refresh</button>
          <button
            className="btn-danger-outline"
            disabled={clearing || logs.length === 0}
            onClick={async () => {
              setClearing(true);
              try { await api.clearLogs(token, user._id); setLogs([]); }
              finally { setClearing(false); }
            }}
          >
            {clearing ? "Clearing…" : "Clear all"}
          </button>
        </div>
      </header>

      <main className="page-main" style={{ display: "flex", flexDirection: "column", gap: 0 }}>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
          {(["all", "info", "warn", "error"] as const).map(l => (
            <button key={l} className={levelFilter === l ? "btn-sm" : "btn-ghost btn-sm"} onClick={() => setLevelFilter(l)}>{l}</button>
          ))}
          <div style={{ width: 1, background: "var(--border)", margin: "0 4px" }} />
          {(["all", "x", "instagram", "system", "ai"] as const).map(p => (
            <button key={p} className={platformFilter === p ? "btn-sm" : "btn-ghost btn-sm"} onClick={() => setPlatformFilter(p)}>{p}</button>
          ))}
        </div>

        <div style={{ flex: 1, overflowY: "auto", fontFamily: "monospace", fontSize: 12, background: "#0d0d0d", borderRadius: 6, padding: "10px 12px", minHeight: 0, height: "calc(100vh - 180px)" }}>
          {loading ? (
            <div style={{ color: "var(--muted)", padding: 16 }}>Loading…</div>
          ) : err ? (
            <div style={{ color: "var(--red)", padding: 16 }}>{err}</div>
          ) : visible.length === 0 ? (
            <div style={{ color: "var(--muted)", padding: 16 }}>No log entries.</div>
          ) : (
            visible.map(entry => (
              <div key={entry._id} style={{ display: "flex", gap: 6, marginBottom: 3, alignItems: "flex-start" }}>
                <span style={{ color: "var(--muted)", whiteSpace: "nowrap", flexShrink: 0, fontSize: 11 }}>
                  {new Date(entry.ts).toLocaleTimeString()}
                </span>
                <span className={`badge ${PLATFORM_BADGE[entry.platform] ?? "badge-dim"}`} style={{ flexShrink: 0, fontSize: 10 }}>
                  {entry.platform}
                </span>
                <span className={`badge ${CONTEXT_BADGE[entry.context] ?? "badge-dim"}`} style={{ flexShrink: 0, fontSize: 10 }}>
                  {entry.context}
                </span>
                <span style={{ color: LEVEL_COLOR[entry.level] ?? "var(--fg)", wordBreak: "break-word", flex: 1 }}>
                  {entry.message}
                </span>
                {entry.payload !== undefined && (
                  <button
                    className="btn-ghost btn-sm"
                    style={{ fontSize: 10, padding: "1px 6px", flexShrink: 0 }}
                    onClick={() => setPayload(entry.payload)}
                  >
                    payload
                  </button>
                )}
              </div>
            ))
          )}
          <div ref={bottomRef} />
        </div>
      </main>

      {payload !== null && (
        <div className="modal-overlay" onClick={e => e.target === e.currentTarget && setPayload(null)}>
          <div className="modal" style={{ width: 700, maxWidth: "95vw", maxHeight: "80vh", display: "flex", flexDirection: "column" }}>
            <div className="modal-header">
              <h2>Payload</h2>
              <button className="modal-close" onClick={() => setPayload(null)}>✕</button>
            </div>
            <div style={{ overflowY: "auto", flex: 1, background: "#111", borderRadius: 6, padding: "16px 18px", color: "var(--fg)" }}>
              <PayloadViewer payload={payload} />
            </div>
            <div className="modal-footer" style={{ marginTop: 12 }}>
              <button className="btn-ghost" onClick={() => setPayload(null)}>Close</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
