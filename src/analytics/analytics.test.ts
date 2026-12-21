import { describe, expect, it } from "vitest";
import { findCycles } from "./arbitrage";
import { findFlips } from "./flips";
import { buildMarket, type Pair } from "./market";
import { bestRoute, valueHoldings } from "./portfolio";
import { rankTrends, seriesStats } from "./trends";
import { valueAll } from "./valuation";

// Items: 1 = Divine (base), 2 = Exalted, 3 = Chaos, 4 = Thing
const pair = (a: number, b: number, mid: number, vol = 1000, sigma = 0.01, hours = 10): Pair => ({
  a, b, volA: vol, volB: vol * mid, lo: mid * Math.exp(-2 * sigma), hi: mid * Math.exp(2 * sigma), mid,
  hours, sigma, stockA: 100, stockB: 100,
});

const D = 1, E = 2, C = 3, T = 4;
// 1 div = 400 ex, 1 div = 25 chaos, 1 chaos = 16 ex (consistent), 1 thing = 2 chaos; thing->ex is mispriced (40 ex instead of 32)
const pairs = [pair(D, E, 400), pair(D, C, 25), pair(C, E, 16), pair(T, C, 2, 500), pair(T, E, 40, 500)];
const market = buildMarket(pairs);
const values = valueAll(market, D);

describe("valuation", () => {
  it("prices items in the base via the most liquid path", () => {
    expect(values.get(D)).toBe(1);
    expect(values.get(E)).toBeCloseTo(1 / 400);
    expect(values.get(C)).toBeCloseTo(1 / 25);
    // Thing is two hops out; its Exalted pair carries more base-unit volume (50 div) than its Chaos pair (40 div).
    expect(values.get(T)).toBeCloseTo(40 / 400);
  });
});

describe("arbitrage", () => {
  const opts = { maxHops: 4, feePct: 0, minLiquidity: 0, minHours: 1, minProfit: 0.01, limit: 10 };

  it("finds the mispriced loop and reports it once", () => {
    const cycles = findCycles(market, values, opts);
    // Thing -> Exalted (40) -> Chaos (40/16 = 2.5) -> Thing (2.5/2 = 1.25): +25%
    const loop = cycles.find((c) => c.path.includes(T) && c.path.length === 4);
    expect(loop).toBeDefined();
    expect(loop!.profit).toBeCloseTo(0.25, 5);
    expect(new Set(cycles.map((c) => [...c.path.slice(0, -1)].sort().join())).size).toBe(cycles.length);
  });

  it("per-hop fees can kill a loop", () => {
    expect(findCycles(market, values, { ...opts, feePct: 8 }).filter((c) => c.path.includes(T))).toHaveLength(0);
  });

  it("ignores a consistent market", () => {
    const fair = buildMarket([pair(D, E, 400), pair(D, C, 25), pair(C, E, 16)]);
    expect(findCycles(fair, valueAll(fair, D), opts)).toHaveLength(0);
  });
});

describe("flips", () => {
  it("ranks by net hourly swing times liquidity and drops fee-negative pairs", () => {
    const ps = [pair(D, E, 400, 1000, 0.025), pair(D, C, 25, 1000, 0.001)];
    const flips = findFlips(ps, valueAll(buildMarket(ps), D), 10, { feePct: 0.5, minLiquidity: 0, minHours: 1, limit: 10 });
    expect(flips).toHaveLength(1);
    expect(flips[0].pair.b).toBe(E);
    expect(flips[0].net).toBeCloseTo(Math.exp(0.05) * 0.995 ** 2 - 1, 6);
  });
});

describe("portfolio", () => {
  it("finds a better multi-hop route than the direct pair", () => {
    // Direct Thing->Chaos gives 2; via Exalted gives 40/16 = 2.5
    const r = bestRoute(market, values, T, C, { maxHops: 3, feePct: 0, minLiquidity: 0 })!;
    expect(r.path).toEqual([T, E, C]);
    expect(r.rate).toBeCloseTo(2.5);
  });

  it("values holdings and skips unknown items", () => {
    const ids: Record<string, number> = { div: D, chaos: C };
    const v = valueHoldings({ div: 2, chaos: 50, mystery: 9 }, (m) => ids[m], values);
    expect(v.total).toBeCloseTo(4);
    expect(v.rows.find((r) => r.meta === "mystery")!.total).toBe(0);
  });
});

describe("trends", () => {
  it("ranks by absolute change and filters thin items", () => {
    const t = rankTrends(new Map([[E, 1], [C, 1], [T, 1]]), new Map([[E, 1.1], [C, 0.7], [T, 3]]), new Map([[E, 10], [C, 10], [T, 0]]), 1);
    expect(t.map((x) => x.item)).toEqual([C, E]);
  });

  it("computes slope per day from a steady rise", () => {
    const s = seriesStats([0, 1, 2, 3].map((d) => ({ t: d * 86_400, v: 1.1 ** d })))!;
    expect(s.slopePerDay).toBeCloseTo(0.1, 6);
    expect(s.volatility).toBeCloseTo(0, 6);
  });
});
