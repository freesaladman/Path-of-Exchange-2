import type { ItemId, Market } from "./market";
import { bestRoute, type Route } from "./portfolio";

export interface SourceOption {
  from: ItemId;
  route: Route;
  /** Units of `from` spent per target unit. */
  costPerUnit: number;
  /** Divines spent per target unit (at market value of `from`). */
  costDiv: number;
  /** costDiv vs the target's market value: 0 = paying exactly market, 0.1 = 10% over. */
  premium: number;
  /** How many target units your holding of `from` could buy (0 if you don't hold it). */
  affordable: number;
  held: number;
}

export interface PlanStep {
  option: SourceOption;
  /** Target units bought this way. */
  units: number;
  /** Units of `from` spent. */
  spend: number;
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
    options.push({
      from,
      route,
      costPerUnit,
      costDiv,
      premium: targetValue ? costDiv / targetValue - 1 : 0,
      affordable: held * route.rate,
      held,
    });
  }
  options.sort((a, b) => a.costDiv - b.costDiv);

  const steps: PlanStep[] = [];
  let remaining = want;
  let costDiv = 0;
  for (const option of options) {
    if (remaining <= 0) break;
    if (option.affordable <= 0) continue;
    const units = Math.min(remaining, option.affordable);
    steps.push({ option, units, spend: units * option.costPerUnit });
    costDiv += units * option.costDiv;
    remaining -= units;
  }
  return { options, steps, covered: want - Math.max(0, remaining), costDiv, short: Math.max(0, remaining) };
}
