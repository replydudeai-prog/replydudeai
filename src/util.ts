export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function randInt(min: number, max: number): number {
  const a = Math.ceil(min);
  const b = Math.floor(max);
  return Math.floor(Math.random() * (b - a + 1)) + a;
}

export function pickRandomDelaySeconds({ min, max }: { min: number; max: number }): number {
  return randInt(min, max);
}

export async function humanPause(minMs: number, maxMs: number): Promise<void> {
  await sleep(randInt(minMs, maxMs));
}

export function clampText(text: unknown, maxLen: number): string {
  const t = String(text ?? "").trim();
  if (t.length <= maxLen) return t;
  return `${t.slice(0, Math.max(0, maxLen - 1))}…`;
}
