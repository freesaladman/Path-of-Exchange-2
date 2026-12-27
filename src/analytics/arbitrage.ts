import { edgeLiquidity, feeFactor, type Edge, type ItemId, type Market } from "./market";

export interface ArbOptions {
  maxHops: number;
  feePct: number;
  /** Each hop must have traded at least this much (in base units) in the window. */
  minLiquidity: number;
  /** Each hop must have traded in at least this many hours of the window. */
  minHours: number;
  /** Only keep cycles at or above this mid-rate profit (fraction, 0.01 = 1%). */
  minProfit: number;
  limit: number;
  /** Profit above this % is flagged as suspect; 0 = never. */
  suspectPct: number;
  /** If set, only loops that pass through at least one of these items. */
  touches?: Set<ItemId>;
}

export interface Cycle {
  path: ItemId[]; // start ... start
  edges: Edge[];
  /** Profit fractions after fees, using mid / worst rates on every hop. */
  profit: number;
  worst: number;
  /** Smallest per-hop liquidity in base units: how much the loop can realistically carry. */
  bottleneck: number;
  /** profit x bottleneck: rough base units on the table, used for ranking. */
  score: number;
  /** Profit this high almost always means a thin market someone dumped into, not a repeatable loop. */
  suspect: boolean;
}

/** Is a gain over market (a fraction) past the cutoff (a %, 0 = never)? */
export const isSuspect = (over: number, suspectPct: number) => suspectPct > 0 && over > suspectPct / 100;

/**
 * Finds trade loops that end with more of the start item than they began with.
 * Each loop is reported once, rotated to start at its lowest item id.
 */
export function findCycles(market: Market, values: Map<ItemId, number>, o: ArbOptions): Cycle[] {
  const usable = new Map<ItemId, Edge[]>();
  for (const [from, edges] of market.out) {
    const ok = edges.filter((e) => e.hours >= o.minHours && edgeLiquidity(e, values) >= o.minLiquidity);
    if (ok.length) usable.set(from, ok);
  }

  const found: Cycle[] = [];
  const path: ItemId[] = [];
  const edges: Edge[] = [];
  const onPath = new Set<ItemId>();

  const visit = (start: ItemId, node: ItemId, product: number) => {
    for (const e of usable.get(node) ?? []) {
      if (e.to === start && edges.length >= 1) {
        const hops = edges.length + 1;
        if (hops < 3) continue; // 2-hop loops are flips; see flips.ts
        const fee = feeFactor(hops, o.feePct);
        const profit = product * e.mid * fee - 1;
        if (profit >= o.minProfit && (!o.touches || [start, ...path].some((id) => o.touches!.has(id)))) {
          const all = [...edges, e];
          const bottleneck = Math.min(...all.map((h) => edgeLiquidity(h, values)));
          found.push({
            path: [...path, start],
            edges: all,
            profit,
            worst: all.reduce((x, h) => x * h.worst, 1) * fee - 1,
            bottleneck,
            score: profit * bottleneck,
            suspect: isSuspect(profit, o.suspectPct),
          });
        }
        continue;
      }
      if (e.to <= start || onPath.has(e.to) || edges.length + 1 >= o.maxHops) continue;
      path.push(e.to);
      edges.push(e);
      onPath.add(e.to);
      visit(start, e.to, product * e.mid);
      onPath.delete(e.to);
      edges.pop();
      path.pop();
    }
  };

  for (const start of usable.keys()) {
    path.length = 0;
    path.push(start);
    onPath.clear();
    onPath.add(start);
    visit(start, start, 1);
  }

  return found.sort((x, y) => y.score - x.score).slice(0, o.limit);
}
