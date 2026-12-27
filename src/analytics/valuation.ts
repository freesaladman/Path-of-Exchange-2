import { pairLiquidity, type ItemId, type Market } from "./market";

const REFINE_PASSES = 4;

/**
 * Values every reachable item in units of `base`, robust to junk pairs.
 *
 * 1. Seed: walk out from the base in hop layers, pricing each item from the pairs into the
 *    layer before it.
 * 2. Refine: re-price every item as the weighted median of what *all* its pairs say, given
 *    the current values of the other side. A pair's weight is hours traded x value traded, so
 *    the deep markets set the price and hundreds of tiny ones can't outvote them.
 *
 * `anchors` (Exalted, Chaos) keep their direct price against the base: those markets are
 * deep enough to be the price, and the crowd of thinner pairs would only blur them.
 */
export function valueAll(market: Market, base: ItemId, anchors: ItemId[] = []): Map<ItemId, number> {
  let values = seed(market, base);
  const fixed = new Map<ItemId, number>([[base, 1]]);
  for (const a of anchors) {
    const direct = (market.out.get(a) ?? []).find((e) => e.to === base);
    if (direct) fixed.set(a, direct.mid);
  }
  for (const [a, x] of fixed) values.set(a, x);
  for (let pass = 0; pass < REFINE_PASSES; pass++) {
    const next = new Map<ItemId, number>(fixed);
    for (const [item] of values) {
      if (fixed.has(item)) continue;
      const mine = values.get(item)!;
      const quotes: { value: number; weight: number }[] = [];
      for (const e of market.out.get(item) ?? []) {
        // e: item -> other at e.mid "other per item", so one item is worth mid x other.
        const other = values.get(e.to);
        if (!other) continue;
        // Count the smaller side's value: a fat-finger fill (3 essences for 312 divines) is only
        // worth the few items sold, however much was paid.
        const value = e.mid * other;
        quotes.push({ value, weight: Math.max(1, e.hours) * e.volFrom * Math.min(mine, value) });
      }
      next.set(item, quotes.length ? weightedMedian(quotes) : values.get(item)!);
    }
    values = next;
  }
  return values;
}

function seed(market: Market, base: ItemId): Map<ItemId, number> {
  const values = new Map<ItemId, number>([[base, 1]]);
  let frontier: ItemId[] = [base];
  while (frontier.length) {
    const quotes = new Map<ItemId, { value: number; weight: number }[]>();
    for (const known of frontier) {
      const knownValue = values.get(known)!;
      for (const e of market.out.get(known) ?? []) {
        if (values.has(e.to)) continue;
        // e: known -> to at e.mid "to per known", so one `to` is worth knownValue / mid.
        let list = quotes.get(e.to);
        if (!list) quotes.set(e.to, (list = []));
        list.push({ value: knownValue / e.mid, weight: Math.max(1, e.hours) });
      }
    }
    frontier = [];
    for (const [id, list] of quotes) {
      values.set(id, weightedMedian(list));
      frontier.push(id);
    }
  }
  return values;
}

export function weightedMedian(xs: { value: number; weight: number }[]): number {
  const sorted = [...xs].sort((a, b) => a.value - b.value);
  const half = sorted.reduce((s, x) => s + x.weight, 0) / 2;
  let acc = 0;
  for (const x of sorted) {
    acc += x.weight;
    if (acc >= half) return x.value;
  }
  return sorted[sorted.length - 1].value;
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
