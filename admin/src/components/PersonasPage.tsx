import { useState, useEffect, useCallback } from "react";
import MDEditor from "@uiw/react-md-editor";
import { api, Persona, UserRow } from "../api";

interface Props {
  token: string;
  user: UserRow;
  onBack: () => void;
}

export default function PersonasPage({ token, user, onBack }: Props) {
  const [personas, setPersonas] = useState<Persona[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<Persona | null>(null);
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const list = await api.listPersonas(token, user._id);
      setPersonas(list);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [token, user._id]);

  useEffect(() => { load(); }, [load]);

  return (
    <div className="page">
      <header className="page-header">
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <button className="btn-ghost btn-icon" onClick={onBack} title="Back">← Back</button>
          <div>
            <div className="page-title">Personas</div>
            <div className="page-sub">@{user._id} · {personas.length} persona{personas.length !== 1 ? "s" : ""}</div>
          </div>
        </div>
        <button className="btn-primary" onClick={() => setCreating(true)} style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <span style={{ fontSize: 16 }}>+</span> New
        </button>
      </header>
      <main className="page-main">
        {error && <div className="error banner">{error}</div>}
        {loading ? (
          <div className="empty">Loading…</div>
        ) : personas.length === 0 ? (
          <div style={{
            display: "flex", flexDirection: "column", alignItems: "center", gap: 16,
            padding: "80px 20px", color: "var(--muted)",
          }}>
            <div style={{ fontSize: 48, opacity: 0.15 }}>🎭</div>
            <div style={{ fontSize: 15, fontWeight: 500 }}>No personas yet</div>
            <div style={{ fontSize: 13, opacity: 0.6, maxWidth: 320, textAlign: "center" }}>
              Personas define how the bot writes — its personality, tone, and style across all comments.
            </div>
            <button className="btn-primary" onClick={() => setCreating(true)}>Create your first persona</button>
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {personas.map(p => (
              <PersonaCard key={p._id} persona={p} onEdit={() => setEditing(p)} onDelete={async () => {
                if (!confirm(`Delete persona "${p.name}"?`)) return;
                await api.deletePersona(token, user._id, p._id);
                await load();
              }} />
            ))}
          </div>
        )}
      </main>

      {(creating || editing) && (
        <PersonaModal
          initial={editing ?? null}
          onSave={async (name, text) => {
            if (editing) {
              await api.updatePersona(token, user._id, editing._id, name, text);
            } else {
              await api.createPersona(token, user._id, name, text);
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

function PersonaCard({ persona: p, onEdit, onDelete }: { persona: Persona; onEdit: () => void; onDelete: () => void }) {
  const [expanded, setExpanded] = useState(false);
  const lines = p.text.split("\n");
  const previewLines = lines.slice(0, 4).join("\n");
  const isLong = lines.length > 4 || p.text.length > 300;
  const wordCount = p.text.split(/\s+/).filter(Boolean).length;

  return (
    <div style={{
      background: "linear-gradient(135deg, rgba(15,18,37,.8), rgba(22,26,53,.8))",
      border: "1px solid var(--border)",
      borderRadius: 12,
      padding: 0,
      overflow: "hidden",
      transition: "border-color .2s, box-shadow .2s",
    }}
    onMouseEnter={e => { e.currentTarget.style.borderColor = "rgba(99,102,241,.35)"; e.currentTarget.style.boxShadow = "0 4px 20px rgba(99,102,241,.08)"; }}
    onMouseLeave={e => { e.currentTarget.style.borderColor = "var(--border)"; e.currentTarget.style.boxShadow = "none"; }}
    >
      {/* Header */}
      <div style={{
        display: "flex", justifyContent: "space-between", alignItems: "center",
        padding: "14px 18px", borderBottom: "1px solid rgba(255,255,255,.04)",
      }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <div style={{
            width: 32, height: 32, borderRadius: 8,
            background: "linear-gradient(135deg, #6366f1, #8b5cf6)",
            display: "flex", alignItems: "center", justifyContent: "center",
            fontSize: 14, fontWeight: 700, color: "#fff",
          }}>
            {p.name.charAt(0).toUpperCase()}
          </div>
          <div>
            <div style={{ fontWeight: 600, fontSize: 14, color: "var(--text)" }}>{p.name}</div>
            <div style={{ fontSize: 11, color: "var(--muted)", opacity: 0.6, marginTop: 1 }}>
              {wordCount} words · {p.text.length} chars
            </div>
          </div>
        </div>
        <div style={{ display: "flex", gap: 6 }}>
          <button onClick={onEdit} style={{
            background: "rgba(99,102,241,.1)", border: "1px solid rgba(99,102,241,.25)", borderRadius: 6,
            color: "#a5b4fc", cursor: "pointer", padding: "5px 12px", fontSize: 12, fontWeight: 500,
            transition: "all .15s",
          }}
          onMouseEnter={e => { e.currentTarget.style.background = "rgba(99,102,241,.2)"; e.currentTarget.style.borderColor = "rgba(99,102,241,.5)"; }}
          onMouseLeave={e => { e.currentTarget.style.background = "rgba(99,102,241,.1)"; e.currentTarget.style.borderColor = "rgba(99,102,241,.25)"; }}
          >Edit</button>
          <button onClick={onDelete} style={{
            background: "rgba(248,113,113,.06)", border: "1px solid rgba(248,113,113,.15)", borderRadius: 6,
            color: "rgba(248,113,113,.7)", cursor: "pointer", padding: "5px 12px", fontSize: 12, fontWeight: 500,
            transition: "all .15s",
          }}
          onMouseEnter={e => { e.currentTarget.style.background = "rgba(248,113,113,.12)"; e.currentTarget.style.color = "#f87171"; }}
          onMouseLeave={e => { e.currentTarget.style.background = "rgba(248,113,113,.06)"; e.currentTarget.style.color = "rgba(248,113,113,.7)"; }}
          >Delete</button>
        </div>
      </div>

      {/* Body */}
      <div style={{ padding: "14px 18px" }}>
        <div style={{
          fontSize: 13, color: "var(--muted)", whiteSpace: "pre-wrap", wordBreak: "break-word",
          lineHeight: 1.6, position: "relative",
          maxHeight: expanded ? "none" : 100, overflow: "hidden",
        }}>
          {expanded ? p.text : previewLines}
          {!expanded && isLong && (
            <div style={{
              position: "absolute", bottom: 0, left: 0, right: 0, height: 40,
              background: "linear-gradient(transparent, rgba(15,18,37,.95))",
            }} />
          )}
        </div>

        {isLong && (
          <button onClick={() => setExpanded(!expanded)} style={{
            background: "none", border: "none", color: "var(--accent)",
            cursor: "pointer", fontSize: 12, padding: "6px 0 0", fontWeight: 500,
          }}>
            {expanded ? "↑ Show less" : "↓ Show more"}
          </button>
        )}
      </div>
    </div>
  );
}

function PersonaModal({ initial, onSave, onClose }: {
  initial: Persona | null;
  onSave: (name: string, text: string) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [text, setText] = useState(initial?.text ?? "");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");

  const save = async () => {
    if (!name.trim()) { setErr("Name is required"); return; }
    if (!text.trim()) { setErr("Text is required"); return; }
    setSaving(true);
    setErr("");
    try {
      await onSave(name.trim(), text.trim());
    } catch (e) {
      setErr((e as Error).message);
      setSaving(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="modal" style={{ maxWidth: 620, gap: 20 }}>
        <div className="modal-header">
          <h2 style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ fontSize: 20 }}>🎭</span>
            {initial ? "Edit persona" : "New persona"}
          </h2>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <label style={{ fontSize: 11, color: "var(--muted)", fontWeight: 600, textTransform: "uppercase", letterSpacing: ".05em" }}>Name</label>
          <input
            value={name}
            onChange={e => setName(e.target.value)}
            placeholder="e.g. Crypto Degen, Professional Dev, Casual Observer"
            style={{
              background: "var(--surface2)", border: "1px solid var(--border)", color: "var(--text)",
              borderRadius: 8, padding: "10px 14px", fontSize: 14, outline: "none", width: "100%",
              transition: "border-color .15s", fontFamily: "inherit",
            }}
            onFocus={e => (e.target.style.borderColor = "var(--accent)")}
            onBlur={e => (e.target.style.borderColor = "var(--border)")}
            autoFocus
          />
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <label style={{ fontSize: 11, color: "var(--muted)", fontWeight: 600, textTransform: "uppercase", letterSpacing: ".05em" }}>Persona text (markdown)</label>
            <span style={{ fontSize: 11, color: "var(--muted)", opacity: 0.5 }}>
              {text.split(/\s+/).filter(Boolean).length} words · {text.length} chars
            </span>
          </div>
          <div data-color-mode="dark">
            <MDEditor
              value={text}
              onChange={v => setText(v ?? "")}
              height={280}
              preview="edit"
            />
          </div>
        </div>

        {err && (
          <div style={{
            color: "#f87171", fontSize: 13, padding: "10px 14px",
            background: "rgba(248,113,113,.06)", border: "1px solid rgba(248,113,113,.15)",
            borderRadius: 8,
          }}>{err}</div>
        )}

        <div className="modal-footer" style={{ marginTop: 4 }}>
          <button className="btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn-primary" disabled={saving} onClick={save}>
            {saving ? "Saving…" : initial ? "Save changes" : "Create persona"}
          </button>
        </div>
      </div>
    </div>
  );
}
