import { minimumPurchase, wholePurchase } from "./orders";
import { edgeLiquidity, type Edge, type ItemId, type Market } from "./market";

export interface Route {
  path: ItemId[];
  edges: Edge[];
  /** Units of the target received per unit given, after fees. */
  rate: number;
}

interface RouteOptions {
  maxHops: number;
  feePct: number;
  minLiquidity: number;
}

/** Keep alternatives into the target so rounding can change which route wins. */
export function routesTo(
  market: Market, values: Map<ItemId, number>, from: ItemId, to: ItemId, o: RouteOptions,
): Route[] {
  if (from === to) return [{ path: [from], edges: [], rate: 1 }];
  const keep = 1 - o.feePct / 100;
  type State = { rate: number; edges: Edge[] };
  let layer = new Map<ItemId, State>([[from, { rate: 1, edges: [] }]]);
  const routes: Route[] = [];
  for (let hop = 1; hop <= o.maxHops; hop++) {
    const next = new Map<ItemId, State>();
    for (const [node, s] of layer) {
      for (const e of market.out.get(node) ?? []) {
        if (edgeLiquidity(e, values) < o.minLiquidity) continue;
        if (e.to === from || s.edges.some((x) => x.from === e.to)) continue;
        const rate = s.rate * e.mid * keep;
        if (e.to === to) {
          const edges = [...s.edges, e];
          routes.push({ path: [from, ...edges.map((edge) => edge.to)], edges, rate });
          continue;
        }
        const cur = next.get(e.to);
        if (!cur || rate > cur.rate) next.set(e.to, { rate, edges: [...s.edges, e] });
      }
    }
    layer = next;
  }
  return routes.sort((a, b) => b.rate - a.rate);
}

export function bestRoute(...args: Parameters<typeof routesTo>): Route | null {
  return routesTo(...args)[0] ?? null;
}

export function routeMinimum(route: Route, feePct: number) {
  return minimumPurchase(route.edges.map((edge) => edge.mid * (1 - feePct / 100)));
}

export function purchaseRoute(route: Route, feePct: number, held: number, want = Infinity) {
  const order = wholePurchase(route.edges.map((edge) => edge.mid * (1 - feePct / 100)), held, want);
  return order && { ...order, route };
}

export function bestConversion(
  market: Market, values: Map<ItemId, number>, from: ItemId, to: ItemId, o: RouteOptions, held: number,
) {
  let best: ReturnType<typeof purchaseRoute> = null;
  for (const route of routesTo(market, values, from, to, o)) {
    const order = purchaseRoute(route, o.feePct, held);
    if (!order) continue;
    if (!best || order.units > best.units || (order.units === best.units && order.spend < best.spend)) best = order;
  }
  return best;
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
