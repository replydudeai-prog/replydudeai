import { useState, useEffect, useCallback, useRef } from "react";
import { api } from "../api";

interface LogEntry {
  _id: string;
  userId: string;
  ts: string;
  level: "info" | "warn" | "error";
  platform: string;
  context: string;
  message: string;
}

interface Props {
  token: string;
  userId: string;
  onClose: () => void;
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
};

const CONTEXT_BADGE: Record<string, string> = {
  mentions: "badge-dim",
  account:  "badge-green",
  search:   "badge-dim",
  scroll:   "badge-dim",
  session:  "badge-yellow",
  auth:     "badge-purple",
};

export default function LogsModal({ token, userId, onClose }: Props) {
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [clearing, setClearing] = useState(false);
  const [err, setErr] = useState("");
  const [filter, setFilter] = useState<"all" | "info" | "warn" | "error">("all");
  const [platformFilter, setPlatformFilter] = useState<"all" | "x" | "instagram" | "system">("all");
  const bottomRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    setErr("");
    setLoading(true);
    try {
      const data = await api.listLogs(token, userId, 500);
      setLogs(data.logs.reverse() as LogEntry[]); // show oldest first
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [token, userId]);

  useEffect(() => { load(); }, [load]);

  // Live tail via WebSocket
  useEffect(() => {
    const base = import.meta.env.VITE_BACKEND_URL ?? window.location.origin;
    const wsUrl = base.replace(/^http/, "ws") + "/ws";
    let ws: WebSocket;
    let dead = false;
    const connect = () => {
      ws = new WebSocket(wsUrl);
      ws.onopen = () => ws.send(JSON.stringify({ userId }));
      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data as string) as { event: string; userId?: string; data?: LogEntry };
          if (msg.event === "activity-log" && msg.userId === userId && msg.data) {
            setLogs(prev => [...prev, msg.data!]);
          }
        } catch { /* ignore */ }
      };
      ws.onclose = () => { if (!dead) setTimeout(connect, 3000); };
      ws.onerror = () => ws.close();
    };
    connect();
    return () => { dead = true; ws?.close(); };
  }, [userId]);

  useEffect(() => {
    // scroll to bottom when logs update
    bottomRef.current?.scrollIntoView();
  }, [logs]);

  const visible = logs.filter(l =>
    (filter === "all" || l.level === filter) &&
    (platformFilter === "all" || l.platform === platformFilter)
  );

  return (
    <div className="modal-overlay" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="modal" style={{ width: 900, maxWidth: "97vw", maxHeight: "85vh", display: "flex", flexDirection: "column" }}>
        <div className="modal-header">
          <h2>Activity Logs — @{userId}</h2>
          <button className="modal-close" onClick={onClose}>✕</button>
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", padding: "0 0 12px" }}>
          {(["all", "info", "warn", "error"] as const).map(l => (
            <button
              key={l}
              className={filter === l ? "btn-sm" : "btn-ghost btn-sm"}
              onClick={() => setFilter(l)}
            >{l}</button>
          ))}
          <div style={{ width: 1, background: "var(--border)", margin: "0 4px" }} />
          {(["all", "x", "instagram", "system"] as const).map(p => (
            <button
              key={p}
              className={platformFilter === p ? "btn-sm" : "btn-ghost btn-sm"}
              onClick={() => setPlatformFilter(p)}
            >{p}</button>
          ))}
          <span style={{ marginLeft: "auto", color: "var(--muted)", fontSize: 12, alignSelf: "center" }}>
            {visible.length} / {logs.length} entries
          </span>
        </div>

        <div style={{ overflowY: "auto", flex: 1, fontFamily: "monospace", fontSize: 12, background: "#0d0d0d", borderRadius: 6, padding: "10px 12px" }}>
          {loading ? (
            <div style={{ color: "var(--muted)", padding: 16 }}>Loading…</div>
          ) : err ? (
            <div style={{ color: "var(--red)", padding: 16 }}>{err}</div>
          ) : visible.length === 0 ? (
            <div style={{ color: "var(--muted)", padding: 16 }}>No log entries.</div>
          ) : (
            visible.map(entry => (
              <div key={entry._id} style={{ display: "flex", gap: 8, marginBottom: 3, alignItems: "flex-start" }}>
                <span style={{ color: "var(--muted)", whiteSpace: "nowrap", flexShrink: 0 }}>
                  {new Date(entry.ts).toLocaleTimeString()}
                </span>
                <span className={`badge ${PLATFORM_BADGE[entry.platform] ?? "badge-dim"}`} style={{ flexShrink: 0, fontSize: 10 }}>
                  {entry.platform}
                </span>
                <span className={`badge ${CONTEXT_BADGE[entry.context] ?? "badge-dim"}`} style={{ flexShrink: 0, fontSize: 10 }}>
                  {entry.context}
                </span>
                <span style={{ color: LEVEL_COLOR[entry.level] ?? "var(--fg)", wordBreak: "break-word" }}>
                  {entry.message}
                </span>
              </div>
            ))
          )}
          <div ref={bottomRef} />
        </div>

        <div className="modal-footer" style={{ marginTop: 12 }}>
          <button className="btn-sm" onClick={load}>Refresh</button>
          <button
            className="btn-danger-outline"
            disabled={clearing || logs.length === 0}
            onClick={async () => {
              setClearing(true);
              try {
                await api.clearLogs(token, userId);
                setLogs([]);
              } finally {
                setClearing(false);
              }
            }}
          >
            {clearing ? "Clearing…" : "Clear all"}
          </button>
          <button className="btn-ghost" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}
