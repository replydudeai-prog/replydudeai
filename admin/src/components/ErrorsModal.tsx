import { useState, useEffect, useCallback, useRef } from "react";
import { api, ErrorRow } from "../api";

interface Props {
  token: string;
  userId: string;
  onClose: () => void;
  onClear: () => void;
}

export default function ErrorsModal({ token, userId, onClose, onClear }: Props) {
  const [errors, setErrors] = useState<ErrorRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [clearing, setClearing] = useState(false);
  const [err, setErr] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [expandedScreenshot, setExpandedScreenshot] = useState<string | null>(null);

  const copyStack = (e: ErrorRow) => {
    const text = [e.message, e.stack].filter(Boolean).join("\n\n");
    navigator.clipboard.writeText(text).then(() => {
      setCopiedId(e._id);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopiedId(null), 2000);
    });
  };

  const load = useCallback(async () => {
    setErr("");
    setLoading(true);
    try {
      const data = await api.listErrors(token, userId);
      setErrors(data.errors);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [token, userId]);

  useEffect(() => { load(); }, [load]);

  const platformBadge = (p: string) => (
    <span className={`badge ${p === "instagram" ? "badge-purple" : "badge-dim"}`}>{p}</span>
  );

  const contextBadge = (c: string) => (
    <span className="badge badge-yellow">{c}</span>
  );

  return (
    <div className="modal-overlay" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="modal" style={{ width: 760, maxWidth: "95vw", maxHeight: "80vh", display: "flex", flexDirection: "column" }}>
        <div className="modal-header">
          <h2>Error log — @{userId}</h2>
          <button className="modal-close" onClick={onClose}>✕</button>
        </div>

        <div style={{ overflowY: "auto", flex: 1, margin: "0 -28px", padding: "0 28px" }}>
          {loading ? (
            <div className="empty">Loading…</div>
          ) : err ? (
            <div className="empty" style={{ color: "var(--red)" }}>{err}</div>
          ) : errors.length === 0 ? (
            <div className="empty">No errors logged for this user.</div>
          ) : (
            <table style={{ marginTop: 8 }}>
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Platform</th>
                  <th>Context</th>
                  <th>Message</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {errors.map(e => (
                  <tr key={e._id}>
                    <td className="muted" style={{ whiteSpace: "nowrap" }}>{new Date(e.occurredAt).toLocaleString()}</td>
                    <td>{platformBadge(e.platform)}</td>
                    <td>{contextBadge(e.context)}</td>
                    <td style={{ color: "var(--red)", maxWidth: 340, wordBreak: "break-word", fontSize: 13 }}>{e.message}</td>
                    <td style={{ whiteSpace: "nowrap" }}>
                      {e.url && (
                        <a href={e.url} target="_blank" rel="noreferrer" style={{ color: "var(--accent)", fontSize: 12, marginRight: 8 }}>link</a>
                      )}
                      {e.screenshotBase64 && (
                        <button
                          className="btn-sm"
                          title="View screenshot"
                          onClick={() => setExpandedScreenshot(e.screenshotBase64!)}
                          style={{ fontSize: 11, marginRight: 6 }}
                        >📷 Screenshot</button>
                      )}
                      {(e.stack || e.message) && (
                        <button
                          className="btn-sm"
                          title="Copy stack trace"
                          onClick={() => copyStack(e)}
                          style={{ fontSize: 11 }}
                        >
                          {copiedId === e._id ? "Copied!" : "Copy stack"}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {expandedScreenshot && (
          <div className="modal-overlay" style={{ zIndex: 1000 }} onClick={() => setExpandedScreenshot(null)}>
            <div style={{ maxWidth: "90vw", maxHeight: "90vh", overflow: "auto" }} onClick={e => e.stopPropagation()}>
              <img src={`data:image/png;base64,${expandedScreenshot}`} style={{ maxWidth: "100%", display: "block", borderRadius: 8 }} />
              <button className="btn-ghost" style={{ marginTop: 12, display: "block", marginLeft: "auto" }} onClick={() => setExpandedScreenshot(null)}>Close</button>
            </div>
          </div>
        )}

        <div className="modal-footer" style={{ marginTop: 16 }}>
          <button className="btn-sm" onClick={load}>Refresh</button>
          <button
            className="btn-danger-outline"
            disabled={clearing || errors.length === 0}
            onClick={async () => {
              setClearing(true);
              try {
                await api.clearErrors(token, userId);
                setErrors([]);
                onClear();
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
