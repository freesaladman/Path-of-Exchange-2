// Market model shared by all analytics. A pair (a, b) carries rates as "B per A".

export type ItemId = number;

export interface Pair {
  a: ItemId;
  b: ItemId;
  volA: number;
  volB: number;
  /** Lowest / highest hourly VWAP in the window, B per A. */
  lo: number;
  hi: number;
  /** Median of the window's hourly prices, B per A: one-off dips and spikes don't move it. */
  mid: number;
  /** Hours in the window this pair traded. */
  hours: number;
  /** Robust (MAD-based) std dev of ln(hourly price): typical hour-to-hour swing, ignoring one-offs. */
  sigma: number;
  /** Times the hourly price crossed its median: real back-and-forth, not a single blip. */
  crossings: number;
  stockA: number;
  stockB: number;
}

/** Raw row from the backend: [a, b, volA, volB, lo, hi, median, hours, sigma, stockA, stockB, crossings]. */
export type PairRow = [number, number, number, number, number, number, number, number, number, number, number, number];

export const toPair = (r: PairRow): Pair => ({
  a: r[0], b: r[1], volA: r[2], volB: r[3], lo: r[4], hi: r[5], mid: r[6],
  hours: r[7], sigma: r[8], stockA: r[9], stockB: r[10], crossings: r[11],
});

/** One direction of a pair: give `from`, receive `to`. Rates are "to per from". */
export interface Edge {
  from: ItemId;
  to: ItemId;
  mid: number;
  /** Rate one typical swing better / worse than the median (not the window's one-off extremes). */
  best: number;
  worst: number;
  /** Units of `from` traded in the window. */
  volFrom: number;
  hours: number;
  pair: Pair;
}

export interface Market {
  pairs: Pair[];
  out: Map<ItemId, Edge[]>;
}

export function buildMarket(pairs: Pair[]): Market {
  const out = new Map<ItemId, Edge[]>();
  const add = (e: Edge) => {
    let list = out.get(e.from);
    if (!list) out.set(e.from, (list = []));
    list.push(e);
  };
  for (const p of pairs) {
    if (!(p.lo > 0 && p.hi > 0 && p.mid > 0)) continue;
    const swing = Math.exp(p.sigma || 0);
    add({ from: p.a, to: p.b, mid: p.mid, best: p.mid * swing, worst: p.mid / swing, volFrom: p.volA, hours: p.hours, pair: p });
    add({ from: p.b, to: p.a, mid: 1 / p.mid, best: swing / p.mid, worst: 1 / (p.mid * swing), volFrom: p.volB, hours: p.hours, pair: p });
  }
  return { pairs, out };
}

/**
 * Base-unit volume of a pair: the smaller of its two sides. Thin markets often trade at
 * wild prices, so a side valued from a mispriced item would otherwise look huge.
 */
export const pairLiquidity = (p: Pair, values: Map<ItemId, number>) =>
  Math.min(p.volA * (values.get(p.a) ?? 0), p.volB * (values.get(p.b) ?? 0));

export const edgeLiquidity = (e: Edge, values: Map<ItemId, number>) => pairLiquidity(e.pair, values);

/** Fee multiplier for `hops` trades at `feePct` percent per hop. */
export const feeFactor = (hops: number, feePct: number) => Math.pow(1 - feePct / 100, hops);

/** A pair may stray this far (as a ratio) from the price implied by item values before it's treated as an outlier. */
export const MAX_DEVIATION = 1.5;

/** How far a pair's own price sits from the consensus implied by item values (1 = agrees). */
export function deviation(p: Pair, values: Map<ItemId, number>): number {
  const va = values.get(p.a);
  const vb = values.get(p.b);
  if (!va || !vb) return Infinity;
  const implied = va / vb; // B per A
  return Math.max(p.mid / implied, implied / p.mid);
}

/**
 * Drops pairs whose price disagrees with the consensus by more than `maxDeviation`x. Those
 * are fat-finger fills or dump markets (e.g. an essence "selling" for 2,653 chaos), and
 * they'd otherwise show up as huge fake loops, flips and routes.
 */
export function withoutOutliers(market: Market, values: Map<ItemId, number>, maxDeviation = MAX_DEVIATION): Market {
  return buildMarket(market.pairs.filter((p) => deviation(p, values) <= maxDeviation));
}
