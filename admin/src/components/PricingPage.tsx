import { useState, useEffect } from "react";
import { api, PricingRow } from "../api";

interface Props { token: string; onBack: () => void; }

const PROVIDERS = ["anthropic", "openai", "gemini", "xai"];
const PROVIDER_LABEL: Record<string, string> = {
  anthropic: "Anthropic", openai: "OpenAI", gemini: "Google Gemini", xai: "xAI",
};

const emptyRow = (): PricingRow =>
  ({ _id: "", provider: "anthropic", inputPer1M: 0, outputPer1M: 0, defaultTemperature: 0.8, defaultMaxOutputTokens: 120 });

function ModelModal({
  title, row, saving, error,
  onChange, onSubmit, onClose, submitLabel,
}: {
  title: string; row: PricingRow; saving: boolean; error: string;
  onChange: (r: PricingRow) => void;
  onSubmit: () => void;
  onClose: () => void;
  submitLabel: string;
}) {
  return (
    <div className="modal-overlay" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="modal">
        <div className="modal-header"><h2>{title}</h2></div>
        <div style={{ paddingTop: 8 }}>
          <div className="field">
            <label>Model ID</label>
            <input autoFocus placeholder="e.g. grok-4-1-fast" value={row._id}
              onChange={e => onChange({ ...row, _id: e.target.value })}
              onKeyDown={e => e.key === "Enter" && onSubmit()} />
          </div>
          <div className="field">
            <label>Provider</label>
            <select value={row.provider} onChange={e => onChange({ ...row, provider: e.target.value })}>
              {PROVIDERS.map(p => <option key={p} value={p}>{PROVIDER_LABEL[p]}</option>)}
            </select>
          </div>
          <div className="field">
            <label>Input per 1M ($)</label>
            <input type="number" step="0.01" min="0" placeholder="0.00"
              value={row.inputPer1M || ""}
              onChange={e => onChange({ ...row, inputPer1M: parseFloat(e.target.value) || 0 })} />
          </div>
          <div className="field">
            <label>Output per 1M ($)</label>
            <input type="number" step="0.01" min="0" placeholder="0.00"
              value={row.outputPer1M || ""}
              onChange={e => onChange({ ...row, outputPer1M: parseFloat(e.target.value) || 0 })} />
          </div>
          <div className="field">
            <label>Default temperature</label>
            <input type="number" step="0.1" min="0" max="2" placeholder="0.8"
              value={row.defaultTemperature ?? ""}
              onChange={e => onChange({ ...row, defaultTemperature: parseFloat(e.target.value) || 0 })} />
          </div>
          <div className="field">
            <label>Default max output tokens</label>
            <input type="number" step="1" min="1" placeholder="120"
              value={row.defaultMaxOutputTokens ?? ""}
              onChange={e => onChange({ ...row, defaultMaxOutputTokens: parseInt(e.target.value) || 120 })} />
          </div>
          {error && <div className="error" style={{ marginTop: 4 }}>{error}</div>}
        </div>
        <div className="modal-footer">
          <button className="btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn-primary" disabled={saving} onClick={onSubmit}>{submitLabel}</button>
        </div>
      </div>
    </div>
  );
}

export default function PricingPage({ token, onBack }: Props) {
  const [rows, setRows]       = useState<PricingRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving]   = useState(false);
  const [error, setError]     = useState("");
  const [saved, setSaved]     = useState(false);
  const [editIdx, setEditIdx] = useState<number | null>(null);
  const [editRow, setEditRow] = useState<PricingRow | null>(null);
  const [addingNew, setAddingNew] = useState(false);
  const [newRow, setNewRow]   = useState<PricingRow>(emptyRow());

  useEffect(() => {
    api.getPricing(token)
      .then(d => setRows(d.pricing))
      .catch(e => setError((e as Error).message))
      .finally(() => setLoading(false));
  }, [token]);

  const save = async (updated: PricingRow[]) => {
    setSaving(true); setError(""); setSaved(false);
    try {
      await api.updatePricing(token, updated.map(r => ({
        model: r._id, provider: r.provider,
        inputPer1M: r.inputPer1M, outputPer1M: r.outputPer1M,
        defaultTemperature: r.defaultTemperature,
        defaultMaxOutputTokens: r.defaultMaxOutputTokens,
      })));
      setRows(updated);
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const commitEdit = async () => {
    if (editIdx === null || !editRow) return;
    if (!editRow._id.trim()) { setError("Model name is required"); return; }
    const updated = rows.map((r, i) => i === editIdx ? editRow : r);
    setEditIdx(null); setEditRow(null);
    await save(updated);
  };

  const deleteRow = async (i: number) => {
    await save(rows.filter((_, idx) => idx !== i));
  };

  const commitNew = async () => {
    if (!newRow._id.trim()) { setError("Model name is required"); return; }
    if (rows.some(r => r._id === newRow._id)) { setError(`Model "${newRow._id}" already exists`); return; }
    setAddingNew(false);
    await save([...rows, newRow]);
    setNewRow(emptyRow());
  };

  const byProvider = PROVIDERS.map(p => ({ provider: p, rows: rows.filter(r => r.provider === p) }));

  return (
    <div className="page">
      <header className="page-header">
        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
          <button className="btn-ghost btn-icon" onClick={onBack}>← Back</button>
          <div>
            <div className="page-title">Model Pricing</div>
            <div className="page-sub">Global — applies to all users · per 1M tokens</div>
          </div>
        </div>
        <div className="header-actions">
          {saved && <span style={{ color: "var(--green)", fontSize: 13 }}>Saved</span>}
          <button className="btn-primary" onClick={() => { setAddingNew(true); setNewRow(emptyRow()); setError(""); }}>
            + Add model
          </button>
        </div>
      </header>

      <main className="page-main">
        {error && !addingNew && !editRow && <div className="error banner" style={{ marginBottom: 16 }}>{error}</div>}

        {loading ? <div className="empty">Loading…</div> : (
          <>
            {byProvider.map(({ provider, rows: prows }) => (
              <div key={provider} className="card" style={{ marginBottom: 16 }}>
                <div style={{ padding: "12px 16px 10px", borderBottom: "1px solid var(--border)", fontWeight: 600, fontSize: 13 }}>
                  {PROVIDER_LABEL[provider] ?? provider}
                  <span style={{ marginLeft: 8, fontWeight: 400, color: "var(--muted)", fontSize: 11 }}>
                    {prows.length} model{prows.length !== 1 ? "s" : ""}
                  </span>
                </div>
                {prows.length === 0
                  ? <div className="empty">No models</div>
                  : <table>
                      <thead><tr>
                        <th>Model</th>
                        <th style={{ textAlign: "right" }}>Input / 1M</th>
                        <th style={{ textAlign: "right" }}>Output / 1M</th>
                        <th style={{ textAlign: "right" }}>Temp</th>
                        <th style={{ textAlign: "right" }}>Max tokens</th>
                        <th></th>
                      </tr></thead>
                      <tbody>
                        {prows.map(row => {
                          const i = rows.indexOf(row);
                          return (
                            <tr key={row._id}>
                              <td className="mono" style={{ fontSize: 12 }}>{row._id}</td>
                              <td style={{ textAlign: "right", color: "#22d3ee" }}>${row.inputPer1M.toFixed(2)}</td>
                              <td style={{ textAlign: "right", color: "#f59e0b" }}>${row.outputPer1M.toFixed(2)}</td>
                              <td style={{ textAlign: "right" }} className="muted">{row.defaultTemperature ?? "—"}</td>
                              <td style={{ textAlign: "right" }} className="muted">{row.defaultMaxOutputTokens ?? "—"}</td>
                              <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                                <button className="btn-ghost" style={{ padding: "3px 10px", fontSize: 12 }}
                                  onClick={() => { setEditIdx(i); setEditRow({ ...row }); setError(""); }}>Edit</button>
                                <button className="btn-ghost" style={{ padding: "3px 10px", fontSize: 12, marginLeft: 6, color: "var(--red)" }}
                                  onClick={() => deleteRow(i)}>Delete</button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>}
              </div>
            ))}
          </>
        )}
      </main>

      {addingNew && (
        <ModelModal
          title="Add model" row={newRow} saving={saving} error={error}
          onChange={setNewRow} onSubmit={commitNew} submitLabel="Add"
          onClose={() => { setAddingNew(false); setError(""); }}
        />
      )}

      {editRow && (
        <ModelModal
          title={`Edit ${editRow._id}`} row={editRow} saving={saving} error={error}
          onChange={setEditRow} onSubmit={commitEdit} submitLabel="Save"
          onClose={() => { setEditIdx(null); setEditRow(null); setError(""); }}
        />
      )}
    </div>
  );
}
