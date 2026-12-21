import { pairLiquidity, type ItemId, type Market } from "./market";

/**
 * Values every reachable item in units of `base`. Works outward from the base in hop
 * layers; within a layer each item takes its price from the most liquid edge into an
 * already-valued item, so thin cross pairs don't distort the price.
 */
export function valueAll(market: Market, base: ItemId): Map<ItemId, number> {
  const values = new Map<ItemId, number>([[base, 1]]);
  let frontier: ItemId[] = [base];
  while (frontier.length) {
    const best = new Map<ItemId, { value: number; liq: number }>();
    for (const known of frontier) {
      const knownValue = values.get(known)!;
      for (const e of market.out.get(known) ?? []) {
        if (values.has(e.to)) continue;
        // e: known -> to at e.mid "to per known", so one `to` is worth knownValue / mid.
        const value = knownValue / e.mid;
        const liq = e.volFrom * knownValue;
        const cur = best.get(e.to);
        if (!cur || liq > cur.liq) best.set(e.to, { value, liq });
      }
    }
    frontier = [];
    for (const [id, { value }] of best) {
      values.set(id, value);
      frontier.push(id);
    }
  }
  return values;
}

/** Total base-unit volume each item traded in the window (both sides of its pairs). */
export function itemLiquidity(market: Market, values: Map<ItemId, number>): Map<ItemId, number> {
  const liq = new Map<ItemId, number>();
  for (const p of market.pairs) {
    const v = pairLiquidity(p, values);
    liq.set(p.a, (liq.get(p.a) ?? 0) + v);
    liq.set(p.b, (liq.get(p.b) ?? 0) + v);
  }
  return liq;
}
