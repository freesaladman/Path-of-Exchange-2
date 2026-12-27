import { isSuspect } from "./arbitrage";
import type { ItemId, Market } from "./market";
import { purchaseRoute, routeMinimum, routesTo, type Route } from "./portfolio";

export interface SourceOption {
  from: ItemId;
  route: Route;
  /** Units of `from` spent per target unit including rounding. */
  costPerUnit: number;
  /** Divines spent per target unit (at market value of `from`). */
  costDiv: number;
  /** costDiv vs the target's market value: 0 = paying exactly market, 0.1 = 10% over. */
  premium: number;
  /** Whole target units your holding of `from` could buy, counting the whole-unit spend each needs (0 if you don't hold it). */
  affordable: number;
  held: number;
  /** Whole units of `from` that buy exactly the requested quantity. */
  spendForWant: number;
  /** Divines that spend is worth. */
  costDivForWant: number;
  /** Units at each stop of the route, for this order. */
  amounts: number[];
  /** So far under market that it's probably a thin, mispriced market. */
  suspect: boolean;
}

export interface PlanStep {
  option: SourceOption;
  /** Target units bought this way. */
  units: number;
  /** Whole units of `from` spent: enough for exactly `units`, never a fraction. */
  spend: number;
  /** Divines that spend is worth. */
  costDiv: number;
}

export interface SourcingPlan {
  options: SourceOption[];
  minimum: { route: Route; amounts: number[] } | null;
  steps: PlanStep[];
  /** Target units the plan gets from your holdings. */
  covered: number;
  /** Total divines spent across steps. */
  costDiv: number;
  /** Units still missing after using everything you hold. */
  short: number;
}

/**
 * Cheapest ways to get `want` units of `target`: every currency you hold (plus `alsoQuote`,
 * e.g. Divine/Exalted/Chaos for reference) priced through its best route after fees, then a
 * greedy plan that spends the cheapest sources first. Suspect orders are used only when nothing
 * believable is left.
 */
export function planSourcing(
  market: Market,
  values: Map<ItemId, number>,
  target: ItemId,
  want: number,
  holdings: Map<ItemId, number>,
  o: { maxHops: number; feePct: number; minLiquidity: number; suspectPct: number; alsoQuote: ItemId[] },
): SourcingPlan {
  want = Math.max(1, Math.floor(want));
  const targetValue = values.get(target) ?? 0;
  const candidates = new Set<ItemId>([...holdings.keys(), ...o.alsoQuote]);
  candidates.delete(target);

  const sources = [...candidates].flatMap((from) => {
    const value = values.get(from);
    if (!value) return [];
    return [{ from, value, held: holdings.get(from) ?? 0, routes: routesTo(market, values, from, target, o) }];
  });

  // Quotes require the exact request. A funded step can cover part of it.
  function quote(source: typeof sources[number], count: number, exact: boolean): PlanStep | null {
    const { from, value, held, routes } = source;
    let best: PlanStep | null = null;
    for (const route of routes) {
      const order = purchaseRoute(route, o.feePct, exact ? Infinity : held, count);
      if (!order || (exact && order.units !== count)) continue;
      const { units, spend, amounts } = order;
      const costPerUnit = spend / units;
      const costDiv = costPerUnit * value;
      // Value received over divines spent.
      const suspect = isSuspect(targetValue / costDiv - 1, o.suspectPct);
      if (best) {
        const worse = Number(suspect) - Number(best.option.suspect) || costDiv - best.option.costDiv;
        if (worse > 0 || (worse === 0 && units <= best.units)) continue;
      }
      const option: SourceOption = {
        from, route, costPerUnit, costDiv, held,
        premium: targetValue ? costDiv / targetValue - 1 : 0,
        affordable: purchaseRoute(route, o.feePct, held)?.units ?? 0,
        spendForWant: spend, costDivForWant: spend * value, amounts, suspect,
      };
      best = { option, units, spend, costDiv: spend * value };
    }
    return best;
  }

  const rank = (a: SourceOption, b: SourceOption) => Number(a.suspect) - Number(b.suspect) || a.costDiv - b.costDiv;
  const options = sources.flatMap((source) => {
    const full = quote(source, want, true);
    return full ? [full.option] : [];
  }).sort(rank);

  const steps: PlanStep[] = [];
  let remaining = want;
  let costDiv = 0;
  let available = sources.filter((s) => s.held > 0);
  while (remaining > 0) {
    const choices = available.flatMap((source) => {
      const step = quote(source, remaining, false);
      return step ? [step] : [];
    });
    const next = choices.sort((a, b) => rank(a.option, b.option))[0];
    if (!next) break;
    steps.push(next);
    costDiv += next.costDiv;
    remaining -= next.units;
    available = available.filter((s) => s.from !== next.option.from);
  }
  // A partial first purchase can leave a remainder too small for the next source.
  const full = options.find((option) => option.held >= option.spendForWant);
  // Believability beats price: a suspect order never displaces believable steps just for being cheaper,
  // and a believable one replaces suspect steps even when it costs more.
  const cheaper = !!full && full.costDivForWant < costDiv - 1e-12;
  const better = full?.suspect
    ? cheaper && steps.every((s) => s.option.suspect)
    : cheaper || steps.some((s) => s.option.suspect);
  if (full && (remaining || better)) {
    steps.splice(0, steps.length, { option: full, units: want, spend: full.spendForWant, costDiv: full.costDivForWant });
    remaining = 0;
    costDiv = full.costDivForWant;
  }
  let minimum: SourcingPlan["minimum"] = null;
  if (!steps.length) {
    for (const source of available) {
      const route = source.routes[0];
      if (!route) continue;
      const order = routeMinimum(route, o.feePct);
      if (order && (!minimum || order.end < minimum.amounts[minimum.amounts.length - 1])) {
        minimum = { route, amounts: order.amounts };
      }
    }
  }
  return { options, minimum, steps, covered: want - remaining, costDiv, short: remaining };
}
