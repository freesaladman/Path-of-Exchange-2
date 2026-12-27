export const pct = (x: number, digits = 1) => `${x >= 0 ? "+" : ""}${(x * 100).toFixed(digits)}%`;

/** Compact number: 1234567 -> 1.23M, 0.00123 -> 0.00123. */
export function num(x: number): string {
  if (!isFinite(x)) return "-";
  const a = Math.abs(x);
  if (a >= 1e6) return `${(x / 1e6).toFixed(2)}M`;
  if (a >= 1e4) return `${(x / 1e3).toFixed(1)}k`;
  if (a >= 100) return x.toFixed(0);
  if (a >= 1) return x.toFixed(2);
  if (a === 0) return "0";
  return x.toPrecision(3);
}

/** A rate shown the readable way round: "1 A = 296 B" or "1 B = 3.4 A" when A is the cheap one. */
export function rateText(rate: number, a: string, b: string): string {
  return rate >= 1 ? `1 ${a} = ${num(rate)} ${b}` : `1 ${b} = ${num(1 / rate)} ${a}`;
}

/**
 * An order limit as a price of `b` in `a`: "1 B ≤ N A" for a buy (any cheaper fill is better) or "1 B ≥ N A" for a sell.
 * `rate` is units of B per A, like rateText.
 */
export function limitText(rate: number, a: string, b: string, side: "buy" | "sell"): string {
  return `1 ${b} ${side === "buy" ? "≤" : "≥"} ${num(1 / rate)} ${a}`;
}

export const when = (ts: number) => new Date(ts * 1000).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" });

export function ago(ts: number): string {
  const mins = Math.round((Date.now() / 1000 - ts) / 60);
  if (mins < 60) return `${mins}m ago`;
  if (mins < 48 * 60) return `${Math.round(mins / 60)}h ago`;
  return `${Math.round(mins / 1440)}d ago`;
}

/** Order amounts must stay exact even when the stack is large. */
export function orderText(path: number[], amounts: number[], name: (id: number) => string): string {
  return path.map((id, i) => `${amounts[i].toLocaleString()} ${name(id)}`).join(" \u2192 ");
}

/** File size: 512 -> "1 KB", 5_300_000 -> "5.3 MB". */
export function bytes(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)} GB`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)} MB`;
  return `${Math.ceil(n / 1e3)} KB`;
}
