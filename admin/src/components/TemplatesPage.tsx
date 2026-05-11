import { useState, useEffect } from "react";
import { api, Template } from "../api";

type AccountEntry = { handle: string; instructions: string[] };
type KeywordEntry = { term: string; instructions: string[] };

function TemplateModal({
  initial,
  onSave,
  onClose,
}: {
  initial?: Template;
  onSave: (data: { name: string; description: string; xAccounts: AccountEntry[]; instagramAccounts: AccountEntry[]; keywords: KeywordEntry[] }) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState(initial?._id ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [xAccounts, setXAccounts] = useState<AccountEntry[]>(initial?.xAccounts ?? []);
  const [instagramAccounts, setInstagramAccounts] = useState<AccountEntry[]>(initial?.instagramAccounts ?? []);
  const [keywords, setKeywords] = useState<KeywordEntry[]>(initial?.keywords ?? []);
  const [kwInput, setKwInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const addXAccount = () => setXAccounts(a => [...a, { handle: "", instructions: [] }]);
  const removeXAccount = (i: number) => setXAccounts(a => a.filter((_, j) => j !== i));
  const updateXAccount = (i: number, patch: Partial<AccountEntry>) =>
    setXAccounts(a => a.map((acc, j) => j === i ? { ...acc, ...patch } : acc));

  const addInstagramAccount = () => setInstagramAccounts(a => [...a, { handle: "", instructions: [] }]);
  const removeInstagramAccount = (i: number) => setInstagramAccounts(a => a.filter((_, j) => j !== i));
  const updateInstagramAccount = (i: number, patch: Partial<AccountEntry>) =>
    setInstagramAccounts(a => a.map((acc, j) => j === i ? { ...acc, ...patch } : acc));

  const addKeyword = () => {
    const term = kwInput.trim();
    if (!term || keywords.some(k => k.term === term)) return;
    setKeywords(k => [...k, { term, instructions: [] }]);
    setKwInput("");
  };
  const removeKeyword = (i: number) => setKeywords(k => k.filter((_, j) => j !== i));
  const updateKeyword = (i: number, patch: Partial<KeywordEntry>) =>
    setKeywords(k => k.map((kw, j) => j === i ? { ...kw, ...patch } : kw));

  const save = async () => {
    if (!name.trim()) { setError("Name is required"); return; }
    setLoading(true);
    try {
      await onSave({ name: name.trim(), description, xAccounts, instagramAccounts, keywords });
      onClose();
    } catch (err) {
      setError((err as Error).message);
      setLoading(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="modal" style={{ maxWidth: 620, width: "100%" }}>
        <div className="modal-header">
          <h2>{initial ? `Edit "${initial._id}"` : "New Template"}</h2>
        </div>

        {error && <div className="error banner">{error}</div>}

        {!initial && (
          <div className="field">
            <label>Template name</label>
            <input value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Blockchain" />
          </div>
        )}

        <div className="field">
          <label>Description</label>
          <input value={description} onChange={e => setDescription(e.target.value)} placeholder="Short description" />
        </div>

        <div className="edit-section-label">X Accounts</div>
        <div className="acct-editor">
          {xAccounts.map((a, i) => (
            <div key={i} className="acct-row">
              <div className="acct-row-main">
                <input value={a.handle} placeholder="handle (without @)"
                  onChange={e => updateXAccount(i, { handle: e.target.value.trim().replace(/^@/, "") })} />
                <textarea
                  placeholder="Instructions"
                  value={a.instructions.join("\n")}
                  style={{ resize: "none", overflow: "hidden", minHeight: 48 }}
                  ref={el => { if (el) { el.style.height = "auto"; el.style.height = el.scrollHeight + "px"; } }}
                  onInput={e => { const t = e.currentTarget; t.style.height = "auto"; t.style.height = t.scrollHeight + "px"; }}
                  onChange={e => updateXAccount(i, { instructions: e.target.value.split("\n").map(s => s.trim()).filter(Boolean) })}
                />
              </div>
              <button type="button" className="acct-remove" onClick={() => removeXAccount(i)}>×</button>
            </div>
          ))}
          <button type="button" className="btn-ghost" style={{ marginTop: 8 }} onClick={addXAccount}>+ Add X account</button>
        </div>

        <div className="edit-section-label">Instagram Accounts</div>
        <div className="acct-editor">
          {instagramAccounts.map((a, i) => (
            <div key={i} className="acct-row">
              <div className="acct-row-main">
                <input value={a.handle} placeholder="handle (without @)"
                  onChange={e => updateInstagramAccount(i, { handle: e.target.value.trim().replace(/^@/, "") })} />
                <textarea
                  placeholder="Instructions"
                  value={a.instructions.join("\n")}
                  style={{ resize: "none", overflow: "hidden", minHeight: 48 }}
                  ref={el => { if (el) { el.style.height = "auto"; el.style.height = el.scrollHeight + "px"; } }}
                  onInput={e => { const t = e.currentTarget; t.style.height = "auto"; t.style.height = t.scrollHeight + "px"; }}
                  onChange={e => updateInstagramAccount(i, { instructions: e.target.value.split("\n").map(s => s.trim()).filter(Boolean) })}
                />
              </div>
              <button type="button" className="acct-remove" onClick={() => removeInstagramAccount(i)}>×</button>
            </div>
          ))}
          <button type="button" className="btn-ghost" style={{ marginTop: 8 }} onClick={addInstagramAccount}>+ Add Instagram account</button>
        </div>

        <div className="edit-section-label">Keywords</div>
        <div className="acct-editor">
          {keywords.map((kw, i) => (
            <div key={i} className="acct-row">
              <div className="acct-row-main">
                <input value={kw.term} placeholder="keyword or phrase"
                  onChange={e => updateKeyword(i, { term: e.target.value })} />
                <textarea
                  placeholder="Instructions for this keyword (optional)"
                  value={kw.instructions.join("\n")}
                  style={{ resize: "none", overflow: "hidden", minHeight: 48 }}
                  ref={el => { if (el) { el.style.height = "auto"; el.style.height = el.scrollHeight + "px"; } }}
                  onInput={e => { const t = e.currentTarget; t.style.height = "auto"; t.style.height = t.scrollHeight + "px"; }}
                  onChange={e => updateKeyword(i, { instructions: e.target.value.split("\n").map(s => s.trim()).filter(Boolean) })}
                />
              </div>
              <button type="button" className="acct-remove" onClick={() => removeKeyword(i)}>×</button>
            </div>
          ))}
          <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
            <input value={kwInput} onChange={e => setKwInput(e.target.value)}
              onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); addKeyword(); } }}
              placeholder="Type keyword and press Enter" style={{ flex: 1 }} />
            <button type="button" className="btn-ghost" onClick={addKeyword}>+ Add</button>
          </div>
        </div>

        <div className="modal-footer">
          <button className="btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn-primary" onClick={save} disabled={loading}>{loading ? "Saving…" : "Save"}</button>
        </div>
      </div>
    </div>
  );
}

export default function TemplatesPage({ token, onBack }: { token: string; onBack: () => void }) {
  const [rows, setRows] = useState<Template[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<Template | null>(null);
  const [adding, setAdding] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState<string | null>(null);

  const load = async () => {
    try {
      const { templates } = await api.getTemplates(token);
      setRows(templates);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const handleCreate = async (data: { name: string; description: string; xAccounts: AccountEntry[]; instagramAccounts: AccountEntry[]; keywords: KeywordEntry[] }) => {
    await api.createTemplate(token, { name: data.name, description: data.description, xAccounts: data.xAccounts, instagramAccounts: data.instagramAccounts, keywords: data.keywords });
    await load();
  };

  const handleUpdate = async (id: string, data: { name: string; description: string; xAccounts: AccountEntry[]; instagramAccounts: AccountEntry[]; keywords: KeywordEntry[] }) => {
    await api.updateTemplate(token, id, { description: data.description, xAccounts: data.xAccounts, instagramAccounts: data.instagramAccounts, keywords: data.keywords });
    await load();
  };

  const handleDelete = async (id: string) => {
    await api.deleteTemplate(token, id);
    setDeleteConfirm(null);
    await load();
  };

  return (
    <div className="page">
      <header className="page-header">
        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
          <button className="btn-ghost btn-icon" onClick={onBack}>← Back</button>
          <div className="page-title">Templates</div>
        </div>
        <div className="header-actions">
          <button className="btn-primary" onClick={() => setAdding(true)}>+ New template</button>
        </div>
      </header>

      <main className="page-main">
        {error && <div className="error banner">{error}</div>}
        {loading ? <div style={{ color: "var(--muted)" }}>Loading…</div> : (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {rows.map(t => (
              <div key={t._id} className="edit-card" style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
                <div>
                  <div style={{ fontWeight: 600, marginBottom: 4 }}>{t._id}</div>
                  {t.description && <div style={{ color: "var(--muted)", fontSize: 13, marginBottom: 8 }}>{t.description}</div>}
                  <div style={{ fontSize: 12, color: "var(--muted)" }}>
                    {t.xAccounts.length} X · {t.instagramAccounts.length} IG · {t.keywords.length} keywords
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginTop: 8 }}>
                    {t.keywords.map(kw => (
                      <span key={kw.term} style={{ background: "var(--surface2)", padding: "1px 6px", borderRadius: 4, fontSize: 12 }}>{kw.term}</span>
                    ))}
                  </div>
                </div>
                <div style={{ display: "flex", gap: 8, flexShrink: 0 }}>
                  <button className="btn-ghost" onClick={() => setEditing(t)}>Edit</button>
                  <button className="btn-danger" onClick={() => setDeleteConfirm(t._id)}>Delete</button>
                </div>
              </div>
            ))}
          </div>
        )}
      </main>

      {adding && (
        <TemplateModal onSave={handleCreate} onClose={() => setAdding(false)} />
      )}

      {editing && (
        <TemplateModal
          initial={editing}
          onSave={data => handleUpdate(editing._id, data)}
          onClose={() => setEditing(null)}
        />
      )}

      {deleteConfirm && (
        <div className="modal-overlay" onClick={e => e.target === e.currentTarget && setDeleteConfirm(null)}>
          <div className="modal modal-sm">
            <div className="modal-header"><h2>Delete "{deleteConfirm}"?</h2></div>
            <p style={{ color: "var(--muted)", margin: "0 0 24px" }}>This will permanently delete the template.</p>
            <div className="modal-footer">
              <button className="btn-ghost" onClick={() => setDeleteConfirm(null)}>Cancel</button>
              <button className="btn-danger" onClick={() => handleDelete(deleteConfirm)}>Delete</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
