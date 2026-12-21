import type { ItemId, Market } from "./market";
import { bestRoute, type Route } from "./portfolio";

export interface SourceOption {
  from: ItemId;
  route: Route;
  /** Units of `from` spent per target unit (before rounding up to whole units). */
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
 * greedy plan that spends the cheapest sources first.
 */
export function planSourcing(
  market: Market,
  values: Map<ItemId, number>,
  target: ItemId,
  want: number,
  holdings: Map<ItemId, number>,
  o: { maxHops: number; feePct: number; minLiquidity: number; alsoQuote: ItemId[] },
): SourcingPlan {
  want = Math.max(1, Math.floor(want));
  const targetValue = values.get(target) ?? 0;
  const candidates = new Set<ItemId>([...holdings.keys(), ...o.alsoQuote]);
  candidates.delete(target);

  const options: SourceOption[] = [];
  for (const from of candidates) {
    const route = bestRoute(market, values, from, target, o);
    if (!route || !(route.rate > 0)) continue;
    const costPerUnit = 1 / route.rate;
    const costDiv = costPerUnit * (values.get(from) ?? 0);
    const held = holdings.get(from) ?? 0;
    const fromValue = values.get(from) ?? 0;
    const spendFor = (units: number) => Math.ceil(units * costPerUnit - 1e-9);
    // Whole target units you can buy while the whole-unit spend stays within what you hold.
    let affordable = Math.floor(held * route.rate + 1e-9);
    while (affordable > 0 && spendFor(affordable) > held) affordable--;
    options.push({
      from,
      route,
      costPerUnit,
      costDiv,
      premium: targetValue ? costDiv / targetValue - 1 : 0,
      affordable,
      held,
      spendForWant: spendFor(want),
      costDivForWant: spendFor(want) * fromValue,
    });
  }
  options.sort((a, b) => a.costDiv - b.costDiv);

  // Whole target units only, cheapest source first: each takes as many whole units as it can afford, the next covers the rest.
  const steps: PlanStep[] = [];
  const used = new Set<ItemId>();
  let remaining = want;
  let costDiv = 0;
  while (remaining > 0) {
    const open = options.filter((o) => !used.has(o.from) && o.affordable > 0);
    const option = open[0];
    if (!option) break;
    used.add(option.from);
    const units = Math.min(remaining, option.affordable);
    const spend = Math.ceil(units * option.costPerUnit - 1e-9);
    const cost = spend * (values.get(option.from) ?? 0);
    steps.push({ option, units, spend, costDiv: cost });
    costDiv += cost;
    remaining -= units;
  }
  return { options, steps, covered: want - remaining, costDiv, short: remaining };
}
