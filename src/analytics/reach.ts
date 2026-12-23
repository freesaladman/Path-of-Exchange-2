// What you can actually do with what you hold: which rotation of a loop you can start,
// and whether your stack is big enough to make a flip.
import type { Cycle } from "./arbitrage";
import type { Flip } from "./flips";
import type { ItemId } from "./market";
import { amountsFor, minimumRoundTrip } from "./orders";

/** Share of a market's window volume you can realistically take without moving it. */
export const MARKET_SHARE = 0.1;

export interface LoopPlan {
  path: ItemId[];
  start: ItemId;
  amounts: number[];
  spend: number;
  end: number;
  orders: number;
  net: number;
  worst: number;
  best: number;
  gainDiv: number;
  mine: boolean;
}

/** Compare rotations using complete, profitable orders within the stack and market limits. */
export function planLoop(c: Cycle, held: Map<ItemId, number> | null, values: Map<ItemId, number>, feePct: number): LoopPlan | null {
  const keep = 1 - feePct / 100;
  let best: LoopPlan | null = null;
  for (let k = 0; k < c.edges.length; k++) {
    const start = c.edges[k].from;
    const have = held ? held.get(start) ?? 0 : Infinity;
    const value = values.get(start);
    if (!have || !value) continue;
    const cap = Math.floor(Math.min(have, (c.bottleneck * MARKET_SHARE) / value));
    const edges = [...c.edges.slice(k), ...c.edges.slice(0, k)];
    const order = minimumRoundTrip(edges.map((e) => e.mid * keep), cap, value);
    if (!order || (best && best.gainDiv >= order.gainDiv)) continue;
    const scenario = (key: "worst" | "best") =>
      amountsFor(edges.map((e) => e[key] * keep), order.spend)[edges.length] / order.spend - 1;
    best = {
      ...order, start, path: [start, ...edges.map((e) => e.to)], mine: held !== null,
      worst: scenario("worst"), best: scenario("best"),
    };
  }
  return best;
}

export interface FlipPlan {
  side: ItemId;
  other: ItemId;
  /** Smallest whole order and its return after fees on both trades. */
  spend: number;
  buys: number;
  end: number;
  /** Complete orders within the stack and volume limits. */
  orders: number;
  net: number;
  gainDiv: number;
  mine: boolean;
}

function minimumFlip(f: Flip, side: ItemId, values: Map<ItemId, number>, have?: number): FlipPlan | null {
  const value = values.get(side);
  if (!value || !(f.net > 0)) return null;
  const cap = Math.floor(Math.min(have ?? Infinity, (f.liquidity * MARKET_SHARE) / value));
  const forward = side === f.pair.a;
  const other = forward ? f.pair.b : f.pair.a;
  // Both directions improve on the median by exp(sigma) times the per-hop fee factor.
  const factor = Math.sqrt(1 + f.net);
  const out = forward ? f.pair.mid * factor : factor / f.pair.mid;
  const back = forward ? factor / f.pair.mid : f.pair.mid * factor;
  const order = minimumRoundTrip([out, back], cap, value);
  return order && { ...order, side, other, buys: order.amounts[1], mine: have !== undefined };
}

export function marketFlip(f: Flip, values: Map<ItemId, number>): FlipPlan | null {
  return minimumFlip(f, f.pair.a, values) ?? minimumFlip(f, f.pair.b, values);
}

export function planFlip(f: Flip, held: Map<ItemId, number>, values: Map<ItemId, number>): FlipPlan | null {
  let best: FlipPlan | null = null;
  for (const side of [f.pair.a, f.pair.b]) {
    const have = held.get(side);
    if (!have) continue;
    const plan = minimumFlip(f, side, values, have);
    if (plan && (!best || plan.gainDiv > best.gainDiv)) best = plan;
  }
  return best;
}
