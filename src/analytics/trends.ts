import type { ItemId } from "./market";

export interface Trend {
  item: ItemId;
  start: number;
  end: number;
  /** end / start - 1 */
  change: number;
  liquidity: number;
}

/** Compares each item's value at the start vs the end of the window. */
export function rankTrends(
  startValues: Map<ItemId, number>,
  endValues: Map<ItemId, number>,
  liquidity: Map<ItemId, number>,
  minLiquidity: number,
): Trend[] {
  const out: Trend[] = [];
  for (const [item, end] of endValues) {
    const start = startValues.get(item);
    const liq = liquidity.get(item) ?? 0;
    if (!start || !(end > 0) || liq < minLiquidity) continue;
    out.push({ item, start, end, change: end / start - 1, liquidity: liq });
  }
  return out.sort((x, y) => Math.abs(y.change) - Math.abs(x.change));
}

export interface SeriesStats {
  change: number;
  /** Least-squares slope of ln(value), as % per day. */
  slopePerDay: number;
  /** Standard deviation of bucket-to-bucket log returns. */
  volatility: number;
}

export function seriesStats(points: { t: number; v: number }[]): SeriesStats | null {
  const pts = points.filter((p) => p.v > 0);
  if (pts.length < 2) return null;
  const xs = pts.map((p) => p.t / 86_400);
  const ys = pts.map((p) => Math.log(p.v));
  const n = pts.length;
  const mx = xs.reduce((a, b) => a + b) / n;
  const my = ys.reduce((a, b) => a + b) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (xs[i] - mx) * (ys[i] - my);
    den += (xs[i] - mx) ** 2;
  }
  const returns = ys.slice(1).map((y, i) => y - ys[i]);
  const mr = returns.reduce((a, b) => a + b, 0) / returns.length;
  const variance = returns.reduce((a, r) => a + (r - mr) ** 2, 0) / returns.length;
  return {
    change: pts[n - 1].v / pts[0].v - 1,
    slopePerDay: den ? Math.exp(num / den) - 1 : 0,
    volatility: Math.sqrt(variance),
  };
}
