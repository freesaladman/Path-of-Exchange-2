import { SUSPECT_PROFIT } from "./arbitrage";
import { orderGold } from "./gold";
import type { ItemId, Market } from "./market";
import { purchaseRoute, routeMinimum, routesTo, type Route } from "./portfolio";

export interface SellOption {
  target: ItemId;
  route: Route;
  amounts: number[];
  /** Units of the item sold. */
  spend: number;
  /** Units of the item the whole order leaves unsold. */
  left: number;
  /** Units of `target` received. */
  units: number;
  valueDiv: number;
  /** valueDiv vs the market value of what was sold: 0 = exactly market, -0.1 = 10% under. */
  vsMarket: number;
  /** Value per unit sold vs the best single trade's; null if this is a single trade or there is none. */
  vsDirect: number | null;
  gold: number | null;
  /** So far over market that it's probably a thin, mispriced market. Ranked after everything else. */
  suspect: boolean;
}

export interface SellingPlan {
  /** Every whole order that fits, most valuable first, suspect ones last. */
  options: SellOption[];
  /** The smallest workable order, when nothing fits. */
  minimum: { route: Route; amounts: number[] } | null;
}

/** Ways to turn up to `qty` of `item` into any of `targets`, as whole-unit orders. */
export function planSelling(
  market: Market,
  values: Map<ItemId, number>,
  item: ItemId,
  qty: number,
  targets: ItemId[],
  o: { maxHops: number; feePct: number; minLiquidity: number; feeOf: (id: ItemId) => number | null },
): SellingPlan {
  const itemValue = values.get(item) ?? 0;
  const routes = targets
    .filter((t) => t !== item && values.get(t))
    .flatMap((target) => routesTo(market, values, item, target, o).map((route) => ({ target, route })));

  const options: SellOption[] = routes.flatMap(({ target, route }) => {
    const order = purchaseRoute(route, o.feePct, qty);
    if (!order || !itemValue) return [];
    const { spend, units, amounts } = order;
    const valueDiv = units * values.get(target)!;
    const vsMarket = valueDiv / (spend * itemValue) - 1;
    return [{
      target, route, amounts, spend, units, valueDiv, left: qty - spend,
      vsMarket, suspect: vsMarket > SUSPECT_PROFIT, vsDirect: null, gold: orderGold(route.path, amounts, o.feeOf),
    }];
  });
  options.sort((a, b) =>
    Number(a.suspect) - Number(b.suspect) || b.valueDiv - a.valueDiv || a.route.edges.length - b.route.edges.length || (a.gold ?? Infinity) - (b.gold ?? Infinity) || 0);

  const direct = Math.max(0, ...options.filter((x) => x.route.edges.length === 1).map((x) => x.valueDiv / x.spend));
  if (direct) for (const x of options) if (x.route.edges.length > 1) x.vsDirect = x.valueDiv / x.spend / direct - 1;

  let minimum: SellingPlan["minimum"] = null;
  if (!options.length) {
    for (const { route } of routes) {
      const order = routeMinimum(route, o.feePct);
      if (order && (!minimum || order.spend < minimum.amounts[0])) minimum = { route, amounts: order.amounts };
    }
  }
  return { options, minimum };
}
