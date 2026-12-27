import { isSuspect } from "./arbitrage";
import { orderGold } from "./gold";
import { edgeLiquidity, type ItemId, type Market } from "./market";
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
  /** Value per unit sold vs the best believable single trade's; null if this is a single trade or there is none. */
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

/** Selling takes any rounding loss: it already shows in the value, and what isn't sold stays in the stash. */
const ANY_LOSS = 1;

type Options = { maxHops: number; feePct: number; minLiquidity: number; suspectPct: number; feeOf: (id: ItemId) => number | null };

/** One whole order along a route, or null if none fits `qty`. */
function sellOrder(values: Map<ItemId, number>, item: ItemId, qty: number, target: ItemId, route: Route, o: Options): SellOption | null {
  const itemValue = values.get(item) ?? 0;
  const order = purchaseRoute(route, o.feePct, qty, Infinity, ANY_LOSS);
  if (!order || !itemValue) return null;
  const { spend, units, amounts } = order;
  const valueDiv = units * values.get(target)!;
  const vsMarket = valueDiv / (spend * itemValue) - 1;
  return {
    target, route, amounts, spend, units, valueDiv, left: qty - spend,
    vsMarket, suspect: isSuspect(vsMarket, o.suspectPct), vsDirect: null, gold: orderGold(route.path, amounts, o.feeOf),
  };
}

export interface DirectSale {
  target: ItemId;
  /** Null when there's no such market, or the stack is too small for it. */
  sale: SellOption | null;
  /** Smallest stack that can trade, when `qty` is too small. */
  needs: number | null;
  /** The pair traded less than the minimum volume. */
  thin: boolean;
}

/** What one single trade into each target gives. A reference, so thin markets are flagged rather than dropped. */
export function directSales(market: Market, values: Map<ItemId, number>, item: ItemId, qty: number, targets: ItemId[], o: Options): DirectSale[] {
  return targets.filter((t) => t !== item).map((target) => {
    const [route] = values.get(target) ? routesTo(market, values, item, target, { maxHops: 1, feePct: o.feePct, minLiquidity: 0 }) : [];
    if (!route) return { target, sale: null, needs: null, thin: false };
    const sale = sellOrder(values, item, qty, target, route, o);
    return {
      target, sale,
      needs: sale ? null : routeMinimum(route, o.feePct, ANY_LOSS)?.spend ?? null,
      thin: edgeLiquidity(route.edges[0], values) < o.minLiquidity,
    };
  });
}

/** Ways to turn up to `qty` of `item` into any of `targets`, as whole-unit orders. */
export function planSelling(
  market: Market,
  values: Map<ItemId, number>,
  item: ItemId,
  qty: number,
  targets: ItemId[],
  o: Options,
): SellingPlan {
  const routes = targets
    .filter((t) => t !== item && values.get(t))
    .flatMap((target) => routesTo(market, values, item, target, o).map((route) => ({ target, route })));

  const options = routes.flatMap(({ target, route }) => sellOrder(values, item, qty, target, route, o) ?? []);
  options.sort((a, b) =>
    Number(a.suspect) - Number(b.suspect) || b.valueDiv - a.valueDiv || a.route.edges.length - b.route.edges.length || (a.gold ?? Infinity) - (b.gold ?? Infinity) || 0);

  const direct = Math.max(0, ...options.filter((x) => x.route.edges.length === 1 && !x.suspect).map((x) => x.valueDiv / x.spend));
  if (direct) for (const x of options) if (x.route.edges.length > 1) x.vsDirect = x.valueDiv / x.spend / direct - 1;

  let minimum: SellingPlan["minimum"] = null;
  if (!options.length) {
    for (const { route } of routes) {
      const order = routeMinimum(route, o.feePct, ANY_LOSS);
      if (order && (!minimum || order.spend < minimum.amounts[0])) minimum = { route, amounts: order.amounts };
    }
  }
  return { options, minimum };
}
