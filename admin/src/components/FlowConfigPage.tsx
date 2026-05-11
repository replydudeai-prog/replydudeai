import { useState } from "react";
import { UserRow } from "../api";

type FlowSettings = UserRow["flowSettings"];

const DEFAULT_FLOW: FlowSettings = {
  mentionsCount: 5,
  scrollAfterMentionsSec: { min: 60, max: 120 },
  scrollAfterAccountSec: { min: 180, max: 300 },
  scrollAfterKeywordSec: { min: 60, max: 120 },
  scrollWaitPerPostMs: { min: 2000, max: 5000 },
};

function RangeInput({ label, value, onChange, unit }: {
  label: string; value: { min: number; max: number };
  onChange: (v: { min: number; max: number }) => void; unit: string;
}) {
  return (
    <div className="flow-range">
      <span className="flow-range-label">{label}</span>
      <input type="number" min="1" step="1" value={value.min} style={{ width: 70 }}
        onChange={e => onChange({ ...value, min: Number(e.target.value) })} />
      <span style={{ color: "var(--muted)", fontSize: 13 }}>–</span>
      <input type="number" min="1" step="1" value={value.max} style={{ width: 70 }}
        onChange={e => onChange({ ...value, max: Number(e.target.value) })} />
      <span style={{ fontSize: 13, color: "var(--muted)" }}>{unit}</span>
    </div>
  );
}

function FlowChart({ value, onChange }: { value: FlowSettings; onChange: (v: FlowSettings) => void }) {
  const set = (patch: Partial<FlowSettings>) => onChange({ ...value, ...patch });
  return (
    <div className="flowchart">
      <div className="flow-node flow-node-action">
        <div className="flow-node-title">🔔 Check Mentions</div>
        <div className="flow-range">
          <span className="flow-range-label">Check last</span>
          <input type="number" min="1" max="20" step="1" value={value.mentionsCount} style={{ width: 60 }}
            onChange={e => set({ mentionsCount: Number(e.target.value) })} />
          <span style={{ fontSize: 13, color: "var(--muted)" }}>mentions — reply to all unattended</span>
        </div>
      </div>

      <div className="flow-arrow">↓</div>

      <div className="flow-node flow-node-scroll">
        <div className="flow-node-title">👁 Scroll Feed</div>
        <RangeInput label="Duration" value={value.scrollAfterMentionsSec}
          onChange={v => set({ scrollAfterMentionsSec: v })} unit="sec" />
        <RangeInput label="Wait / post" value={value.scrollWaitPerPostMs}
          onChange={v => set({ scrollWaitPerPostMs: v })} unit="ms" />
      </div>

      <div className="flow-arrow">↓</div>

      <div className="flow-node flow-node-action">
        <div className="flow-node-title">💬 Comment on Account</div>
        <div className="flow-node-hint">Picks 1 random account from remaining in cycle — rotates until all done, then resets</div>
      </div>

      <div className="flow-arrow">↓</div>

      <div className="flow-node flow-node-scroll">
        <div className="flow-node-title">👁 Scroll Feed</div>
        <RangeInput label="Duration" value={value.scrollAfterAccountSec}
          onChange={v => set({ scrollAfterAccountSec: v })} unit="sec" />
        <RangeInput label="Wait / post" value={value.scrollWaitPerPostMs}
          onChange={v => set({ scrollWaitPerPostMs: v })} unit="ms" />
      </div>

      <div className="flow-arrow">↓</div>

      <div className="flow-node flow-node-action">
        <div className="flow-node-title">🔍 Keyword Search</div>
        <div className="flow-node-hint">Picks 1 random keyword from remaining in cycle — same rotation logic</div>
      </div>

      <div className="flow-arrow">↓</div>

      <div className="flow-node flow-node-scroll">
        <div className="flow-node-title">👁 Scroll Feed</div>
        <RangeInput label="Duration" value={value.scrollAfterKeywordSec}
          onChange={v => set({ scrollAfterKeywordSec: v })} unit="sec" />
        <RangeInput label="Wait / post" value={value.scrollWaitPerPostMs}
          onChange={v => set({ scrollWaitPerPostMs: v })} unit="ms" />
      </div>

      <div className="flow-arrow">↓</div>

      <div className="flow-node flow-node-end">
        <div className="flow-node-title">✓ Exit</div>
      </div>
    </div>
  );
}

interface Props {
  user: UserRow;
  onSave: (flowSettings: FlowSettings) => Promise<void>;
  onBack: () => void;
}

export default function FlowConfigPage({ user, onSave, onBack }: Props) {
  const [flow, setFlow] = useState<FlowSettings>(user.flowSettings ?? DEFAULT_FLOW);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const handleSave = async () => {
    setError("");
    setLoading(true);
    try {
      await onSave(flow);
    } catch (err) {
      setError((err as Error).message);
      setLoading(false);
    }
  };

  return (
    <div className="page">
      <header className="page-header">
        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
          <button className="btn-ghost btn-icon" onClick={onBack} title="Back">← Back</button>
          <div>
            <div className="page-title">Bot Flow</div>
            <div className="page-sub mono">@{user._id}</div>
          </div>
        </div>
        <div className="header-actions">
          <button className="btn-ghost" onClick={onBack}>Cancel</button>
          <button className="btn-primary" onClick={handleSave} disabled={loading}>
            {loading ? "Saving…" : "Save flow"}
          </button>
        </div>
      </header>

      <main className="page-main">
        {error && <div className="error banner">{error}</div>}
        <div className="edit-card" style={{ maxWidth: 560 }}>
          <p style={{ fontSize: 13, color: "var(--muted)", margin: "0 0 20px" }}>
            Each run follows this sequence. Scroll durations are randomised within the range you set.
            The scroll wait-per-post delay is shared across all three scroll phases.
          </p>
          <FlowChart value={flow} onChange={setFlow} />
        </div>
      </main>
    </div>
  );
}
