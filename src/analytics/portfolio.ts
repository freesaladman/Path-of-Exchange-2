import { edgeLiquidity, type Edge, type ItemId, type Market } from "./market";

export interface Route {
  path: ItemId[];
  edges: Edge[];
  /** Units of the target received per unit given, after fees. */
  rate: number;
}

/**
 * Best way to turn `from` into `to` within `maxHops`, maximizing the received amount at
 * mid rates after a per-hop fee. Only hops with at least `minLiquidity` (base units) count.
 */
export function bestRoute(
  market: Market,
  values: Map<ItemId, number>,
  from: ItemId,
  to: ItemId,
  o: { maxHops: number; feePct: number; minLiquidity: number },
): Route | null {
  if (from === to) return { path: [from], edges: [], rate: 1 };
  const keep = 1 - o.feePct / 100;
  type State = { rate: number; edges: Edge[] };
  let layer = new Map<ItemId, State>([[from, { rate: 1, edges: [] }]]);
  let best: Route | null = null;
  for (let hop = 1; hop <= o.maxHops; hop++) {
    const next = new Map<ItemId, State>();
    for (const [node, s] of layer) {
      for (const e of market.out.get(node) ?? []) {
        if (edgeLiquidity(e, values) < o.minLiquidity) continue;
        if (e.to === from || s.edges.some((x) => x.from === e.to)) continue;
        const rate = s.rate * e.mid * keep;
        const cur = next.get(e.to);
        if (!cur || rate > cur.rate) next.set(e.to, { rate, edges: [...s.edges, e] });
      }
    }
    const hit = next.get(to);
    if (hit && (!best || hit.rate > best.rate)) {
      best = { path: [from, ...hit.edges.map((e) => e.to)], edges: hit.edges, rate: hit.rate };
    }
    next.delete(to);
    layer = next;
  }
  return best;
}

/**
 * What you actually end up with pushing a whole-unit stack through `edges`: every trade must
 * give a whole number of units, so each hop is rounded down. Returns 0 if any hop yields less than one unit.
 */
export function convertWhole(edges: Edge[], amount: number, feePct: number): number {
  const keep = 1 - feePct / 100;
  let a = Math.floor(amount + 1e-9);
  for (const e of edges) {
    a = Math.floor(a * e.mid * keep + 1e-9);
    if (a < 1) return 0;
  }
  return a;
}

export interface HoldingValue {
  meta: string;
  item: ItemId | undefined;
  qty: number;
  unit: number;
  total: number;
}

export function valueHoldings(
  holdings: Record<string, number>,
  idOf: (meta: string) => ItemId | undefined,
  values: Map<ItemId, number>,
): { rows: HoldingValue[]; total: number } {
  const rows = Object.entries(holdings).map(([meta, qty]) => {
    const item = idOf(meta);
    const unit = item === undefined ? 0 : values.get(item) ?? 0;
    return { meta, item, qty, unit, total: unit * qty };
  });
  rows.sort((a, b) => b.total - a.total);
  return { rows, total: rows.reduce((a, r) => a + r.total, 0) };
}
