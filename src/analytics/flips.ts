import { feeFactor, pairLiquidity, type ItemId, type Pair } from "./market";

/** A flip needs the price to cross its median at least this often in the window. */
export const MIN_CROSSINGS = 4;

export interface FlipOptions {
  feePct: number;
  minLiquidity: number;
  minHours: number;
  limit: number;
}

export interface Flip {
  pair: Pair;
  /** Typical round trip from buying one std dev below the mean and selling one above: e^(2σ) - 1. */
  swing: number;
  /** swing after paying the per-hop fee twice (buy, then sell back). */
  net: number;
  /** Full-window hourly VWAP range hi/lo - 1, which includes drift. */
  range: number;
  liquidity: number;
  /** Fraction of window hours this pair traded. */
  activity: number;
  /** Rough base-unit profit per window if you captured net on 1% of the volume. */
  score: number;
}

/**
 * Ranks pairs whose price oscillates enough, with enough volume, that placing a buy below
 * the average and a sell above it should pay. Needs a multi-hour window.
 */
export function findFlips(pairs: Pair[], values: Map<ItemId, number>, windowHours: number, o: FlipOptions): Flip[] {
  const out: Flip[] = [];
  for (const p of pairs) {
    // Needs repeated back-and-forth: a single dip that recovered isn't a flip.
    if (p.hours < Math.max(2, o.minHours) || !(p.sigma > 0) || p.crossings < MIN_CROSSINGS) continue;
    const liquidity = pairLiquidity(p, values);
    if (liquidity < o.minLiquidity) continue;
    const swing = Math.exp(2 * p.sigma) - 1;
    const net = (1 + swing) * feeFactor(2, o.feePct) - 1;
    if (net <= 0) continue;
    out.push({
      pair: p,
      swing,
      net,
      range: p.hi / p.lo - 1,
      liquidity,
      activity: Math.min(1, p.hours / Math.max(1, windowHours)),
      score: net * liquidity * 0.01,
    });
  }
  return out.sort((x, y) => y.score - x.score).slice(0, o.limit);
}
