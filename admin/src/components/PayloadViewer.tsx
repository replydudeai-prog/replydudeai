// Renders log payloads in a human-readable way based on their shape.

interface MediaPayload    { type: "image" | "video"; url: string }
interface YtdlpPayload    { videoUrl: string }
interface GeminiPayload   { description: string }
interface AiPromptPayload {
  provider: string; model: string; temperature: number; maxOutputTokens: number;
  system: string; user: string; hasDirectMedia: boolean; mediaUrl?: string | null;
}

function isMedia(p: unknown): p is MediaPayload {
  return !!p && typeof p === "object" && "type" in p && "url" in p && typeof (p as MediaPayload).url === "string";
}
function isYtdlp(p: unknown): p is YtdlpPayload {
  return !!p && typeof p === "object" && "videoUrl" in p;
}
function isGemini(p: unknown): p is GeminiPayload {
  return !!p && typeof p === "object" && "description" in p && !("system" in p);
}
function isAiPrompt(p: unknown): p is AiPromptPayload {
  return !!p && typeof p === "object" && "system" in p && "user" in p && "provider" in p;
}

// ── Shared inline markdown renderer ──────────────────────────────────────────
function inlineRender(line: string, key: string): React.ReactNode {
  const parts: React.ReactNode[] = [];
  const re = /(\*\*(.+?)\*\*|\*(.+?)\*|`(.+?)`)/g;
  let last = 0, m: RegExpExecArray | null, idx = 0;
  while ((m = re.exec(line)) !== null) {
    if (m.index > last) parts.push(line.slice(last, m.index));
    if (m[2]) parts.push(<strong key={`${key}-b${idx}`}>{m[2]}</strong>);
    else if (m[3]) parts.push(<em key={`${key}-i${idx}`}>{m[3]}</em>);
    else if (m[4]) parts.push(<code key={`${key}-c${idx}`} style={{ background: "#222", padding: "1px 4px", borderRadius: 3 }}>{m[4]}</code>);
    last = m.index + m[0].length;
    idx++;
  }
  if (last < line.length) parts.push(line.slice(last));
  return <>{parts}</>;
}

// ── PromptText: structured prompt renderer with markdown inline support ───────
// Lines ending in ":" → section headers, "- " → bullets, blank → space
function PromptText({ text }: { text: string }) {
  const lines = text.split("\n");
  const nodes: React.ReactNode[] = [];
  let bulletBuf: string[] = [];

  const flushBullets = (key: string) => {
    if (bulletBuf.length === 0) return;
    nodes.push(
      <ul key={key} style={{ margin: "4px 0 4px 16px", padding: 0, listStyle: "disc" }}>
        {bulletBuf.map((b, i) => <li key={i} style={{ marginBottom: 2 }}>{inlineRender(b, `${key}-${i}`)}</li>)}
      </ul>
    );
    bulletBuf = [];
  };

  lines.forEach((raw, i) => {
    const line = raw.trimEnd();
    const key = String(i);

    const bm = line.match(/^[*\-]\s+(.*)/);
    if (bm) { bulletBuf.push(bm[1]); return; }

    flushBullets(`bl-${i}`);

    if (line === "") { nodes.push(<div key={key} style={{ height: 6 }} />); return; }

    if (line.startsWith("IMPORTANT:")) {
      nodes.push(
        <div key={key} style={{ color: "#f59e0b", marginTop: 6, fontSize: 12 }}>
          <strong>IMPORTANT:</strong> {inlineRender(line.slice("IMPORTANT:".length).trim(), key)}
        </div>
      );
      return;
    }

    if (line.endsWith(":") && line.length < 80 && !line.includes("**")) {
      nodes.push(
        <div key={key} style={{ fontWeight: 700, color: "var(--fg)", marginTop: 10, marginBottom: 2, fontSize: 12, textTransform: "uppercase", letterSpacing: "0.05em", opacity: 0.7 }}>
          {line.slice(0, -1)}
        </div>
      );
      return;
    }

    const colonIdx = line.indexOf(": ");
    if (colonIdx > 0 && colonIdx < 30) {
      const k = line.slice(0, colonIdx);
      const v = line.slice(colonIdx + 2);
      const isUrl = v.startsWith("http");
      nodes.push(
        <div key={key} style={{ display: "flex", gap: 8, marginTop: 3, fontSize: 12 }}>
          <span style={{ color: "var(--muted)", flexShrink: 0, minWidth: 80 }}>{k}</span>
          {isUrl
            ? <a href={v} target="_blank" rel="noreferrer" style={{ color: "#60a5fa", wordBreak: "break-all" }}>{v}</a>
            : <span style={{ wordBreak: "break-word" }}>{inlineRender(v, key)}</span>}
        </div>
      );
      return;
    }

    nodes.push(<p key={key} style={{ margin: "3px 0", fontSize: 12, wordBreak: "break-word" }}>{inlineRender(line, key)}</p>);
  });

  flushBullets("final");
  return <>{nodes}</>;
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div style={{ marginBottom: 16 }}>
      <div style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.08em", color: "var(--muted)", marginBottom: 6 }}>
        {title}
      </div>
      {children}
    </div>
  );
}

function Chip({ label, value }: { label: string; value: string | number }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", background: "#1a1a2e", borderRadius: 6, padding: "6px 10px", minWidth: 80 }}>
      <span style={{ fontSize: 10, color: "var(--muted)", marginBottom: 2 }}>{label}</span>
      <span style={{ fontSize: 13, fontWeight: 600 }}>{String(value)}</span>
    </div>
  );
}

function TextBlock({ text }: { text: string }) {
  return (
    <div style={{ background: "#0d0d0d", borderRadius: 6, padding: "10px 14px", fontSize: 13, lineHeight: 1.65, color: "var(--fg)" }}>
      <Markdown text={text} />
    </div>
  );
}

// ── View: Media received ──────────────────────────────────────────────────────
function MediaView({ payload }: { payload: MediaPayload }) {
  const isVideo = payload.type === "video";
  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14 }}>
        <span style={{ fontSize: 28 }}>{isVideo ? "🎬" : "🖼️"}</span>
        <div>
          <div style={{ fontWeight: 700, fontSize: 14 }}>{isVideo ? "Video" : "Image"} detected</div>
          <div style={{ color: "var(--muted)", fontSize: 12 }}>This media will be described by Gemini before generating a reply.</div>
        </div>
      </div>
      <Section title="Media URL">
        <a href={payload.url} target="_blank" rel="noreferrer" style={{ color: "#60a5fa", wordBreak: "break-all", fontSize: 12 }}>{payload.url}</a>
      </Section>
    </div>
  );
}

// ── View: yt-dlp extracted URL ────────────────────────────────────────────────
function YtdlpView({ payload }: { payload: YtdlpPayload }) {
  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14 }}>
        <span style={{ fontSize: 28 }}>⬇️</span>
        <div>
          <div style={{ fontWeight: 700, fontSize: 14 }}>yt-dlp extracted video stream</div>
          <div style={{ color: "var(--muted)", fontSize: 12 }}>Direct stream URL for Gemini to analyse.</div>
        </div>
      </div>
      <Section title="Stream URL">
        <a href={payload.videoUrl} target="_blank" rel="noreferrer" style={{ color: "#60a5fa", wordBreak: "break-all", fontSize: 12 }}>{payload.videoUrl}</a>
      </Section>
    </div>
  );
}

// ── Markdown renderer (handles **bold**, *italic*, # headings, bullet lists) ──
function Markdown({ text }: { text: string }) {
  const lines = text.split("\n");
  const nodes: React.ReactNode[] = [];
  let bulletBuf: string[] = [];

  const flushBullets = (key: string) => {
    if (!bulletBuf.length) return;
    nodes.push(
      <ul key={key} style={{ margin: "4px 0 8px 18px", padding: 0 }}>
        {bulletBuf.map((b, i) => <li key={i} style={{ marginBottom: 3 }}>{inlineRender(b, `${key}-${i}`)}</li>)}
      </ul>
    );
    bulletBuf = [];
  };

  lines.forEach((raw, i) => {
    const line = raw.trimEnd();
    const k = String(i);

    // Headings
    const hm = line.match(/^(#{1,4})\s+(.*)/);
    if (hm) {
      flushBullets(`bl-${i}`);
      const size = [18, 16, 14, 13][hm[1].length - 1] ?? 13;
      nodes.push(<div key={k} style={{ fontWeight: 700, fontSize: size, marginTop: 12, marginBottom: 4 }}>{inlineRender(hm[2], k)}</div>);
      return;
    }

    // Bullets: * or -
    const bm = line.match(/^[\*\-]\s+(.*)/);
    if (bm) { bulletBuf.push(bm[1]); return; }

    flushBullets(`bl-${i}`);

    if (line === "") { nodes.push(<div key={k} style={{ height: 8 }} />); return; }

    nodes.push(<p key={k} style={{ margin: "3px 0", lineHeight: 1.65 }}>{inlineRender(line, k)}</p>);
  });

  flushBullets("final");
  return <>{nodes}</>;
}

// ── View: Gemini media description ────────────────────────────────────────────
function GeminiView({ payload }: { payload: GeminiPayload }) {
  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14 }}>
        <span style={{ fontSize: 28 }}>👁️</span>
        <div>
          <div style={{ fontWeight: 700, fontSize: 14 }}>Gemini media description</div>
          <div style={{ color: "var(--muted)", fontSize: 12 }}>What Gemini saw in the image / video — used as primary context for the reply.</div>
        </div>
      </div>
      <div style={{ background: "#0d0d0d", borderRadius: 6, padding: "12px 16px", fontSize: 13, lineHeight: 1.65 }}>
        <Markdown text={payload.description} />
      </div>
    </div>
  );
}

// ── View: Full AI prompt ──────────────────────────────────────────────────────
function AiPromptView({ payload }: { payload: AiPromptPayload }) {
  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14 }}>
        <span style={{ fontSize: 28 }}>🤖</span>
        <div>
          <div style={{ fontWeight: 700, fontSize: 14 }}>AI Request</div>
          <div style={{ color: "var(--muted)", fontSize: 12 }}>Full context sent to the AI to generate a reply.</div>
        </div>
      </div>

      <Section title="Model settings">
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <Chip label="Provider"    value={payload.provider} />
          <Chip label="Model"       value={payload.model} />
          <Chip label="Temperature" value={payload.temperature} />
          <Chip label="Max tokens"  value={payload.maxOutputTokens} />
          <Chip label="Direct media" value={payload.hasDirectMedia ? "yes" : "no"} />
        </div>
      </Section>

      {payload.mediaUrl && (
        <Section title="Media URL">
          <a href={payload.mediaUrl} target="_blank" rel="noreferrer" style={{ color: "#60a5fa", wordBreak: "break-all", fontSize: 12 }}>
            {payload.mediaUrl}
          </a>
        </Section>
      )}

      <Section title="System prompt — bot persona & rules">
        <TextBlock text={payload.system} />
      </Section>

      <Section title="User prompt — full context sent to AI">
        <div style={{ background: "#0d0d0d", borderRadius: 6, padding: "10px 14px" }}>
          <PromptText text={payload.user} />
        </div>
      </Section>
    </div>
  );
}

// ── View: Screenshot ──────────────────────────────────────────────────────────
interface ScreenshotPayload { type: "screenshot"; data: string; pageInfo?: string }
interface ScreenshotFailedPayload { type: "screenshot-failed"; reason: string; pageInfo?: string }
function isScreenshot(p: unknown): p is ScreenshotPayload {
  return !!p && typeof p === "object" && (p as ScreenshotPayload).type === "screenshot" && typeof (p as ScreenshotPayload).data === "string";
}
function isScreenshotFailed(p: unknown): p is ScreenshotFailedPayload {
  return !!p && typeof p === "object" && (p as ScreenshotFailedPayload).type === "screenshot-failed";
}
function ScreenshotView({ payload }: { payload: ScreenshotPayload }) {
  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14 }}>
        <span style={{ fontSize: 28 }}>📸</span>
        <div>
          <div style={{ fontWeight: 700, fontSize: 14 }}>Timeout screenshot</div>
          <div style={{ color: "var(--muted)", fontSize: 12 }}>Page state at the moment the navigation or selector timed out.</div>
        </div>
      </div>
      {payload.pageInfo && (
        <div style={{ background: "#0d0d0d", borderRadius: 6, padding: "8px 12px", fontSize: 11, color: "var(--muted)", marginBottom: 10, wordBreak: "break-all" }}>
          {payload.pageInfo}
        </div>
      )}
      <img
        src={`data:image/png;base64,${payload.data}`}
        alt="Timeout screenshot"
        style={{ width: "100%", borderRadius: 6, border: "1px solid var(--border)" }}
      />
    </div>
  );
}
function ScreenshotFailedView({ payload }: { payload: ScreenshotFailedPayload }) {
  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14 }}>
        <span style={{ fontSize: 28 }}>📸</span>
        <div>
          <div style={{ fontWeight: 700, fontSize: 14 }}>Screenshot failed</div>
          <div style={{ color: "var(--muted)", fontSize: 12 }}>Chrome was unable to take a screenshot after the timeout — browser may have crashed.</div>
        </div>
      </div>
      {payload.pageInfo && (
        <div style={{ background: "#0d0d0d", borderRadius: 6, padding: "8px 12px", fontSize: 11, color: "var(--muted)", marginBottom: 10, wordBreak: "break-all" }}>
          {payload.pageInfo}
        </div>
      )}
      <div style={{ background: "#0d0d0d", borderRadius: 6, padding: "10px 14px", fontSize: 12, color: "var(--red)", wordBreak: "break-word" }}>
        {payload.reason}
      </div>
    </div>
  );
}

// ── Fallback: raw JSON ────────────────────────────────────────────────────────
function JsonView({ payload }: { payload: unknown }) {
  return <pre style={{ margin: 0, fontSize: 12, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{JSON.stringify(payload, null, 2)}</pre>;
}

// ── View: Token usage & cost ──────────────────────────────────────────────────
interface UsagePayload {
  provider: string; model: string;
  inputTokens: number; outputTokens: number;
  inputCostUsd: number; outputCostUsd: number; totalCostUsd: number;
  rateInput: number; rateOutput: number;
  cacheWriteTokens?: number; cacheReadTokens?: number;
  cacheWriteCostUsd?: number; cacheReadCostUsd?: number;
}
function isUsage(p: unknown): p is UsagePayload {
  return !!p && typeof p === "object" && "totalCostUsd" in p && "inputTokens" in p;
}
function UsageView({ payload }: { payload: UsagePayload }) {
  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14 }}>
        <span style={{ fontSize: 28 }}>💰</span>
        <div>
          <div style={{ fontWeight: 700, fontSize: 14 }}>Token Usage & Cost</div>
          <div style={{ color: "var(--muted)", fontSize: 12 }}>{payload.provider} · {payload.model}</div>
        </div>
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
        <Chip label="Input tokens"  value={payload.inputTokens} />
        <Chip label="Output tokens" value={payload.outputTokens} />
        {payload.cacheWriteTokens != null && <Chip label="Cache write" value={payload.cacheWriteTokens} />}
        {payload.cacheReadTokens  != null && <Chip label="Cache read"  value={payload.cacheReadTokens} />}
        {payload.inputCostUsd  != null && <Chip label="Input cost"  value={`$${payload.inputCostUsd.toFixed(6)}`} />}
        {payload.outputCostUsd != null && <Chip label="Output cost" value={`$${payload.outputCostUsd.toFixed(6)}`} />}
        {payload.cacheWriteCostUsd != null && <Chip label="Cache write cost" value={`$${payload.cacheWriteCostUsd.toFixed(6)}`} />}
        {payload.cacheReadCostUsd  != null && <Chip label="Cache read cost"  value={`$${payload.cacheReadCostUsd.toFixed(6)}`} />}
        {payload.totalCostUsd != null && <Chip label="Total cost" value={`$${payload.totalCostUsd.toFixed(6)}`} />}
      </div>
      {(payload.rateInput != null || payload.rateOutput != null) && (
        <div style={{ fontSize: 11, color: "var(--muted)" }}>
          Rates: ${payload.rateInput}/M input · ${payload.rateOutput}/M output
          {payload.cacheWriteTokens != null && ` · $${(payload.rateInput * 1.25).toFixed(2)}/M cache-write · $${(payload.rateInput * 0.1).toFixed(3)}/M cache-read`}
        </div>
      )}
    </div>
  );
}

// ── View: Campaign AI (analysis & generation) ──────────────────────────────
interface CampaignAiPayload {
  label: string; provider: string; model: string; maxTokens: number;
  systemPrompt: string; userPrompt: string; response: string;
  costUsd: number; responseLength: number;
}
function isCampaignAi(p: unknown): p is CampaignAiPayload {
  return !!p && typeof p === "object" && "systemPrompt" in p && "userPrompt" in p && "response" in p && "label" in p;
}
function isTrendsFetched(p: unknown): p is { label: string; trendingData: Record<string, unknown> } {
  return !!p && typeof p === "object" && "trendingData" in p && "label" in p;
}

function CampaignAiView({ payload }: { payload: CampaignAiPayload }) {
  const labelMap: Record<string, string> = {
    "generate-step1-research": "Campaign Generation — Step 1: Research Queries",
    "generate-step2-config": "Campaign Generation — Step 2: Full Config",
    "generate-trends-fetched": "Campaign Generation — Trends Data Fetched",
    "analyze-step1-research": "Campaign Analysis — Step 1: Research Queries",
    "analyze-step2-analysis": "Campaign Analysis — Step 2: Full Analysis",
    "analyze-trends-fetched": "Campaign Analysis — Trends Data Fetched",
  };

  let prettyResponse: string;
  try { prettyResponse = JSON.stringify(JSON.parse(payload.response), null, 2); }
  catch { prettyResponse = payload.response; }

  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14 }}>
        <span style={{ fontSize: 28 }}>🧠</span>
        <div>
          <div style={{ fontWeight: 700, fontSize: 14 }}>{labelMap[payload.label] ?? payload.label}</div>
          <div style={{ color: "var(--muted)", fontSize: 12 }}>{payload.provider} · {payload.model} · ${payload.costUsd?.toFixed(6) ?? "0"}</div>
        </div>
      </div>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
        <Chip label="Provider" value={payload.provider} />
        <Chip label="Model" value={payload.model} />
        <Chip label="Max tokens" value={payload.maxTokens} />
        <Chip label="Response length" value={`${payload.responseLength} chars`} />
        <Chip label="Cost" value={`$${payload.costUsd?.toFixed(6) ?? "0"}`} />
      </div>

      <Section title="System Prompt">
        <div style={{ background: "#0d0d0d", borderRadius: 6, padding: "10px 14px" }}>
          <PromptText text={payload.systemPrompt} />
        </div>
      </Section>

      <Section title="User Prompt">
        <div style={{ background: "#0d0d0d", borderRadius: 6, padding: "10px 14px", maxHeight: 400, overflowY: "auto" }}>
          <PromptText text={payload.userPrompt} />
        </div>
      </Section>

      <Section title="AI Response">
        <pre style={{ background: "#0a1a0a", borderRadius: 6, padding: "10px 14px", fontSize: 11, lineHeight: 1.5, color: "#c4f0c4", whiteSpace: "pre-wrap", wordBreak: "break-word", maxHeight: 500, overflowY: "auto", border: "1px solid rgba(34,197,94,.1)" }}>
          {prettyResponse}
        </pre>
      </Section>
    </div>
  );
}

// ── View: Trends fetched ─────────────────────────────────────────────────────
function TrendsFetchedView({ payload }: { payload: { label: string; trendingData: Record<string, unknown> } }) {
  const data = payload.trendingData;
  const sections = Object.entries(data).filter(([, v]) => Array.isArray(v) && v.length > 0);
  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14 }}>
        <span style={{ fontSize: 28 }}>📊</span>
        <div>
          <div style={{ fontWeight: 700, fontSize: 14 }}>{payload.label.includes("generate") ? "Campaign Generation" : "Campaign Analysis"} — Trends Data</div>
          <div style={{ color: "var(--muted)", fontSize: 12 }}>{sections.length} sources returned data</div>
        </div>
      </div>
      {sections.map(([key, items]) => (
        <Section key={key} title={`${key} (${(items as unknown[]).length} items)`}>
          <pre style={{ background: "#0d0d0d", borderRadius: 6, padding: "10px 14px", fontSize: 11, color: "#d4d4e8", whiteSpace: "pre-wrap", maxHeight: 300, overflowY: "auto" }}>
            {JSON.stringify(items, null, 2)}
          </pre>
        </Section>
      ))}
      {sections.length === 0 && <div style={{ color: "var(--muted)", fontSize: 12 }}>No trending data was fetched</div>}
    </div>
  );
}

// ── Public component ──────────────────────────────────────────────────────────
export default function PayloadViewer({ payload }: { payload: unknown }) {
  if (isTrendsFetched(payload)) return <TrendsFetchedView payload={payload} />;
  if (isCampaignAi(payload)) return <CampaignAiView payload={payload} />;
  if (isUsage(payload))      return <UsageView payload={payload} />;
  if (isAiPrompt(payload))   return <AiPromptView payload={payload} />;
  if (isGemini(payload))     return <GeminiView payload={payload} />;
  if (isMedia(payload))      return <MediaView payload={payload} />;
  if (isYtdlp(payload))      return <YtdlpView payload={payload} />;
  if (isScreenshot(payload))       return <ScreenshotView payload={payload} />;
  if (isScreenshotFailed(payload)) return <ScreenshotFailedView payload={payload} />;
  return <JsonView payload={payload} />;
}
