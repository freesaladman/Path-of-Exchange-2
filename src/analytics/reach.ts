// What you can actually do with what you hold: which rotation of a loop you can start,
// and whether your stack is big enough to make a flip.
import type { Cycle } from "./arbitrage";
import type { Flip } from "./flips";
import type { ItemId } from "./market";
import { convertWhole } from "./portfolio";

/** Share of a market's window volume you can realistically take without moving it. */
export const MARKET_SHARE = 0.1;

export interface LoopPlan {
  /** Loop rotated to start (and end) on an item you hold. */
  path: ItemId[];
  start: ItemId;
  /** Units of `start` to put in. */
  spend: number;
  /** Whole units of `start` you end with. */
  end: number;
  /** Profit in divines. */
  gainDiv: number;
  /** True when it starts from something you hold; false is the market-wide figure (10% of the thinnest hop). */
  mine: boolean;
}

/** A loop sized to the market instead of your stack, for loops through nothing you hold. */
export function marketLoop(c: Cycle, values: Map<ItemId, number>): LoopPlan {
  const start = c.edges[0].from;
  const spend = Math.max(1, Math.floor((c.bottleneck * MARKET_SHARE) / (values.get(start) || 1)));
  return { path: c.path, start, spend, end: Math.max(spend, Math.floor(spend * (1 + c.profit))), gainDiv: c.profit * c.bottleneck * MARKET_SHARE, mine: false };
}

/**
 * The best way for you to run a loop: try starting at each item in it you hold, push your
 * stack (capped by market size) through every hop, and keep the start that earns the most.
 * Returns null if no start works, e.g. you can't afford one unit of the next step.
 */
export function planLoop(c: Cycle, held: Map<ItemId, number>, values: Map<ItemId, number>, feePct: number): LoopPlan | null {
  const hops = c.edges.length;
  let best: LoopPlan | null = null;
  for (let k = 0; k < hops; k++) {
    const start = c.edges[k].from;
    const have = held.get(start) ?? 0;
    const startValue = values.get(start) ?? 0;
    if (!have || !startValue) continue;
    const cap = (c.bottleneck * MARKET_SHARE) / startValue;
    const spend = Math.floor(Math.min(have, cap));
    if (spend < 1) continue;
    // Every trade gives whole units, so push the stack through hop by hop and round down.
    const rotated = [...c.edges.slice(k), ...c.edges.slice(0, k)];
    const amount = convertWhole(rotated, spend, feePct);
    if (amount <= spend) continue;
    const gainDiv = (amount - spend) * startValue;
    if (!best || gainDiv > best.gainDiv) {
      const path = [...c.path.slice(k, -1), ...c.path.slice(0, k), start];
      best = { path, start, spend, end: amount, gainDiv, mine: true };
    }
  }
  return best;
}

export interface FlipPlan {
  /** Your side of the pair: what you hold and trade out of. */
  side: ItemId;
  other: ItemId;
  spend: number;
  /** Whole units of `other` that buys at the mean rate. */
  buys: number;
  /** Expected profit in divines if you capture the flip's net swing. */
  gainDiv: number;
  /** True when you hold one side; false is the market-wide figure (10% of the pair's volume). */
  mine: boolean;
}

/** A flip sized to the market instead of your stack. */
export function marketFlip(f: Flip, values: Map<ItemId, number>): FlipPlan {
  const spend = Math.max(1, Math.floor((f.liquidity * MARKET_SHARE) / (values.get(f.pair.a) || 1)));
  return { side: f.pair.a, other: f.pair.b, spend, buys: Math.max(1, Math.floor(spend * f.pair.mid)), gainDiv: f.net * f.liquidity * MARKET_SHARE, mine: false };
}

/** How you'd work a flip from your side of the pair, or null if your stack can't buy one unit. */
export function planFlip(f: Flip, held: Map<ItemId, number>, values: Map<ItemId, number>): FlipPlan | null {
  let best: FlipPlan | null = null;
  for (const [side, other, rate] of [
    [f.pair.a, f.pair.b, f.pair.mid],
    [f.pair.b, f.pair.a, 1 / f.pair.mid],
  ] as const) {
    const have = held.get(side) ?? 0;
    const sideValue = values.get(side) ?? 0;
    if (!have || !sideValue) continue;
    const spend = Math.floor(Math.min(have, (f.liquidity * MARKET_SHARE) / sideValue));
    const buys = Math.floor(spend * rate);
    if (buys < 1) continue;
    const gainDiv = spend * sideValue * f.net;
    if (!best || gainDiv > best.gainDiv) best = { side, other, spend, buys, gainDiv, mine: true };
  }
  return best;
}
