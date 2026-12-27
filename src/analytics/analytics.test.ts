import { describe, expect, it } from "vitest";
import { findCycles } from "./arbitrage";
import { findFlips } from "./flips";
import { minimumPurchase, minimumRoundTrip, wholePurchase } from "./orders";
import { buildMarket, withoutOutliers, type Pair } from "./market";
import { purchaseRoute, routesTo, valueHoldings } from "./portfolio";
import { marketFlip, planFlip, planLoop } from "./reach";
import { planSourcing } from "./sourcing";
import { parseSettings } from "../settings";
import { rankTrends, seriesStats } from "./trends";
import { valueAll } from "./valuation";

// Items: 1 = Divine (base), 2 = Exalted, 3 = Chaos, 4 = Thing
const pair = (a: number, b: number, mid: number, vol = 1000, sigma = 0.01, hours = 10): Pair => ({
  a, b, volA: vol, volB: vol * mid, lo: mid * Math.exp(-2 * sigma), hi: mid * Math.exp(2 * sigma), mid,
  hours, sigma, stockA: 100, stockB: 100, crossings: hours - 1,
});

const D = 1, E = 2, C = 3, T = 4;
// 1 div = 400 ex, 1 div = 25 chaos, 1 chaos = 16 ex (consistent), 1 thing = 2 chaos; thing->ex is mispriced (40 ex instead of 32)
const pairs = [pair(D, E, 400), pair(D, C, 25), pair(C, E, 16), pair(T, C, 2, 500), pair(T, E, 40, 500)];
const market = buildMarket(pairs);
const values = valueAll(market, D);

describe("valuation", () => {
  it("prices items from the median of their pairs", () => {
    expect(values.get(D)).toBe(1);
    expect(values.get(E)).toBeCloseTo(1 / 400);
    expect(values.get(C)).toBeCloseTo(1 / 25);
    // Thing is quoted at 0.08 div via Chaos and 0.1 div via Exalted; the median picks one of them.
    expect([2 / 25, 40 / 400].some((x) => Math.abs(values.get(T)! - x) < 1e-9)).toBe(true);
  });

  it("ignores a single fat-finger pair and drops it as an outlier", () => {
    const X = 5;
    // X is ~0.01 div via Divine and Exalted, but one hour someone paid 2,653 chaos for one.
    const ps = [...pairs, pair(X, D, 0.01, 100, 0.01, 20), pair(X, E, 4, 100, 0.01, 20), pair(X, C, 2653, 1, 0, 1)];
    const m = buildMarket(ps);
    const vals = valueAll(m, D);
    expect(vals.get(X)).toBeCloseTo(0.01);
    const clean = withoutOutliers(m, vals);
    expect(clean.pairs.some((p) => p.a === X && p.b === C)).toBe(false);
    expect(clean.pairs.some((p) => p.a === X && p.b === D)).toBe(true);
  });
});

describe("arbitrage", () => {
  const opts = { maxHops: 4, feePct: 0, minLiquidity: 0, minHours: 1, minProfit: 0.01, limit: 10, suspectPct: 30 };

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

  it("only keeps loops through held items when scoped", () => {
    expect(findCycles(market, values, { ...opts, touches: new Set([D]) }).every((c) => c.path.includes(D))).toBe(true);
    expect(findCycles(market, values, { ...opts, touches: new Set([99]) })).toHaveLength(0);
  });

  it("flags loops above the suspect cutoff, never at 0", () => {
    const flags = (suspectPct: number) => findCycles(market, values, { ...opts, suspectPct }).map((c) => c.suspect);
    expect(flags(20)).toContain(true);
    expect(flags(30)).not.toContain(true);
    expect(flags(0)).not.toContain(true);
  });

  it("ignores a consistent market", () => {
    const fair = buildMarket([pair(D, E, 400), pair(D, C, 25), pair(C, E, 16)]);
    expect(findCycles(fair, valueAll(fair, D), opts)).toHaveLength(0);
  });
});

describe("flips", () => {
  it("ranks by net hourly swing times liquidity and drops fee-negative pairs", () => {
    const ps = [pair(D, E, 400, 1000, 0.025), pair(D, C, 25, 1000, 0.001)];
    const flips = findFlips(ps, valueAll(buildMarket(ps), D), { feePct: 0.5, minLiquidity: 0, minHours: 1, minCrossings: 4, limit: 10 });
    expect(flips).toHaveLength(1);
    expect(flips[0].pair.b).toBe(E);
    expect(flips[0].net).toBeCloseTo(Math.exp(0.05) * 0.995 ** 2 - 1, 6);
  });
});

describe("flips need real oscillation", () => {
  it("ignores a pair whose wide swing came from a single dip", () => {
    const blip = { ...pair(D, E, 400, 1000, 0.05), crossings: 1 };
    const real = pair(D, C, 25, 1000, 0.05);
    const ps = [blip, real];
    const flips = findFlips(ps, valueAll(buildMarket(ps), D), { feePct: 0, minLiquidity: 0, minHours: 1, minCrossings: 4, limit: 10 });
    expect(flips.map((f) => f.pair.b)).toEqual([C]);
  });
});

describe("whole orders", () => {
  it("matches an exhaustive check of small orders across different rates and directions", () => {
    for (const rates of [[0.157], [0.157, 6.7], [2.4, 0.45], [0.12, 40, 0.23], [13, 0.012, 6.6]]) {
      const rate = rates.reduce((a, b) => a * b, 1);
      const candidates = Array.from({ length: 250 }, (_, i) => {
        const spend = i + 1;
        const end = rates.reduce((n, r) => Math.floor(n * r + 1e-9), spend);
        return { spend, end };
      }).filter(({ spend, end }) => end >= spend * rate * 0.99 - 1e-9);
      expect(minimumPurchase(rates)?.spend).toBe(candidates[0]?.spend);
      expect(minimumRoundTrip(rates, 250, 1)?.spend).toBe(candidates.find((c) => c.end > c.spend)?.spend);
      for (const held of [5, 32, 79, 250]) {
        const valid = candidates.filter((c) => c.spend <= held);
        expect(wholePurchase(rates, held)?.units).toBe(valid[valid.length - 1]?.end);
      }
    }
  });
});

describe("portfolio", () => {
  it("finds a better multi-hop route than the direct pair", () => {
    // Direct Thing->Chaos gives 2; via Exalted gives 40/16 = 2.5
    const [r] = routesTo(market, values, T, C, { maxHops: 3, feePct: 0, minLiquidity: 0 });
    expect(r.path).toEqual([T, E, C]);
    expect(r.rate).toBeCloseTo(2.5);
  });

  it("uses direct when a nominally better route loses its advantage to rounding", () => {
    const opts = { maxHops: 3, feePct: 0, minLiquidity: 0 };
    const most = (from: number, to: number, held: number) =>
      routesTo(market, values, from, to, opts)
        .flatMap((r) => purchaseRoute(r, opts.feePct, held) ?? [])
        .sort((a, b) => b.units - a.units || a.spend - b.spend)[0];
    expect(most(T, C, 1)?.amounts).toEqual([1, 2]);
    expect(most(T, C, 2)?.amounts).toEqual([2, 80, 5]);
    expect(most(E, D, 5)).toBeUndefined();
  });

  it("values holdings and skips unknown items", () => {
    const ids: Record<string, number> = { div: D, chaos: C };
    const v = valueHoldings({ div: 2, chaos: 50, mystery: 9 }, (m) => ids[m], values);
    expect(v.total).toBeCloseTo(4);
    expect(v.rows.find((r) => r.meta === "mystery")!.total).toBe(0);
  });
});

describe("parseSettings", () => {
  const load = (window: unknown) => parseSettings(JSON.stringify({ window })).window;

  it("keeps a supported window", () => {
    for (const w of ["1h", "6h", "24h", "7d"]) expect(load(w)).toBe(w);
  });

  it("loads old settings with a 30% suspect cutoff", () => {
    const s = parseSettings(JSON.stringify({ source: { feePct: 1 }, arb: { feePct: 1 } }));
    expect([s.source.suspectPct, s.arb.suspectPct]).toEqual([30, 30]);
  });

  it("loads removed or unknown windows as 24h", () => {
    for (const w of ["30d", "league", "2y", "toString", 7, null, undefined]) expect(load(w)).toBe("24h");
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

describe("sourcing", () => {
  const o = { maxHops: 3, feePct: 0, minLiquidity: 0, suspectPct: 30, alsoQuote: [D] };

  it("rejects fractional intermediate purchases and quotes only efficient batches", () => {
    const m = buildMarket([pair(C, E, 0.157), pair(E, T, 2)]);
    const prices = new Map([[C, 1], [E, 6], [T, 3]]);
    const source = (want: number, held: number) => planSourcing(m, prices, T, want, new Map([[C, held]]), o);
    expect(source(1, 5).steps).toHaveLength(0);
    expect(source(1, 5).minimum?.amounts).toEqual([32, 5, 10]);
    expect(source(2, 7).options).toHaveLength(0);
    expect(source(10, 32).steps[0].option.amounts).toEqual([32, 5, 10]);
    expect(source(11, 32).short).toBe(1);
    expect(source(10, 32).options[0].premium).toBeCloseTo(32 / 30 - 1);
  });

  it("ranks sources by divine cost and spends the cheapest first", () => {
    // Thing costs 2 chaos direct (0.08 div) or 40 ex (0.1 div): chaos goes first.
    const plan = planSourcing(market, values, T, 30, new Map([[C, 4], [E, 1000]]), o);
    expect(plan.options[0].costDiv).toBeLessThanOrEqual(plan.options[1].costDiv);
    // 4 chaos buys 2; the other 28 come from Exalted.
    expect(plan.steps[0].option.from).toBe(C);
    expect(plan.steps[0].units).toBeCloseTo(2);
    expect(plan.covered).toBe(30);
    expect(plan.short).toBe(0);
    expect(plan.steps.reduce((s, x) => s + x.units, 0)).toBeCloseTo(30);
  });

  it("only plans whole units and whole-unit spends, so the result is exactly the requested amount", () => {
    const plan = planSourcing(market, values, T, 3, new Map([[C, 5], [E, 1000]]), o);
    expect(plan.covered).toBe(3);
    for (const s of plan.steps) {
      expect(Number.isInteger(s.units)).toBe(true);
      expect(Number.isInteger(s.spend)).toBe(true);
    }
    expect(plan.steps.reduce((n, s) => n + s.units, 0)).toBe(3);
  });

  // A Divine is worth 1; Chaos buys it at 0.609 div (+64%), Exalted at exactly market.
  const dumped = buildMarket([pair(C, D, 1 / 0.609), pair(E, D, 1)]);
  const flat = new Map([[D, 1], [C, 1], [E, 1]]);
  const divines = (want: number, c: number, e: number, suspectPct = 30) =>
    planSourcing(dumped, flat, D, want, new Map([[C, c], [E, e]]), { ...o, maxHops: 1, suspectPct, alsoQuote: [] });

  it("uses a suspect price only when nothing believable is available", () => {
    const plan = divines(100, 1000, 1000);
    expect(plan.options.map((x) => [x.from, x.suspect])).toEqual([[E, false], [C, true]]);
    expect(plan.steps.map((s) => s.option.from)).toEqual([E]);
    expect(divines(100, 1000, 36).steps[0].option).toMatchObject({ from: E, suspect: false });
    expect(divines(100, 1000, 0).steps[0].option).toMatchObject({ from: C, suspect: true });
    expect(divines(100, 1000, 1000, 0).steps[0].option).toMatchObject({ from: C, suspect: false });
  });

  it("never swaps a believable plan for a cheaper suspect one", () => {
    // Two believable sources cover it together; Chaos alone would be cheaper but suspect.
    const m = buildMarket([pair(C, D, 1 / 0.609), pair(E, D, 1), pair(T, D, 1)]);
    const plan = planSourcing(m, new Map([...flat, [T, 1]]), D, 100, new Map([[C, 1000], [E, 50], [T, 50]]), { ...o, maxHops: 1, alsoQuote: [] });
    expect(plan.covered).toBe(100);
    expect(plan.steps.map((s) => s.option.from).sort()).toEqual([E, T]);
  });

  it("reports what holdings can't cover and still quotes unheld currencies", () => {
    const plan = planSourcing(market, values, T, 100, new Map([[C, 4]]), o);
    expect(plan.short).toBeCloseTo(98);
    expect(plan.options.some((x) => x.from === D && x.held === 0)).toBe(true);
  });
});

describe("reach", () => {
  const opts = { maxHops: 4, feePct: 0, minLiquidity: 0, minHours: 1, minProfit: 0.01, limit: 10, suspectPct: 30 };
  const loop = () => findCycles(market, values, opts).find((c) => c.path.includes(T) && c.path.length === 4)!;

  it("rotates a loop to start on what you hold and sizes it to your stack", () => {
    const plan = planLoop(loop(), new Map([[C, 10]]), values, 0)!;
    expect(plan.start).toBe(C);
    expect(plan.path[0]).toBe(C);
    expect(plan.path[plan.path.length - 1]).toBe(C);
    expect(plan.amounts).toEqual([4, 2, 80, 5]);
    expect(plan.orders).toBe(2);
    expect(plan.net).toBeCloseTo(0.25);
    expect(plan.worst).toBeLessThanOrEqual(0);
    expect(plan.gainDiv).toBeCloseTo(2 / 25);
  });

  it("rejects loops without a profitable whole batch even for market estimates", () => {
    const c = loop();
    expect(planLoop({ ...c, bottleneck: 0.01 }, null, values, 0)).toBeNull();
    expect(planLoop(c, new Map([[C, 3]]), values, 0)).toBeNull();
    expect(planLoop(c, new Map([[C, 4]]), values, 0.5)).toBeNull();
  });

  it("rejects a loop you can't afford one unit of the next step for", () => {
    // The loop runs Chaos -> Thing (2 chaos each) -> Exalted -> Chaos: 1 chaos buys half a Thing.
    expect(planLoop(loop(), new Map([[C, 1]]), values, 0)).toBeNull();
    expect(planLoop(loop(), new Map([[99, 1000]]), values, 0)).toBeNull();
  });

  it("only offers a flip your stack can actually make", () => {
    const ps = [pair(D, E, 400, 1000, 0.025)];
    const v2 = valueAll(buildMarket(ps), D);
    const [f] = findFlips(ps, v2, { feePct: 0, minLiquidity: 0, minHours: 1, minCrossings: 4, limit: 10 });
    expect(planFlip(f, new Map([[E, 100]]), v2)).toBeNull(); // 100 ex can't buy 1 div
    const p = planFlip(f, new Map([[E, 800]]), v2)!;
    expect(p.side).toBe(E);
    expect(p).toMatchObject({ spend: 391, buys: 1, end: 410, orders: 2 });
    expect(p.gainDiv).toBeCloseTo(38 / 400);
  });

  it("rejects profitable orders that lose more than 1% of the return to rounding", () => {
    const prices = new Map([[C, 1], [T, 0.5]]);
    const [f] = findFlips([pair(C, T, 2 / Math.sqrt(1.14), 1000, Math.log(1.14) / 2)], prices, {
      feePct: 0, minLiquidity: 0, minHours: 1, minCrossings: 4, limit: 10,
    });
    // 8 -> 16 -> 9 leaves too much of the expected 9.12 on the table.
    expect(planFlip(f, new Map([[C, 8]]), prices)).toBeNull();
    expect(planFlip(f, new Map([[C, 15]]), prices)).toMatchObject({ spend: 15, buys: 30, end: 17 });
  });

  it("vets whole Chance and Annulment orders at both fee-adjusted limits", () => {
    const mid = 0.157 / 1.02;
    const prices = new Map([[C, 1], [T, 1 / mid]]);
    const [f] = findFlips([pair(C, T, mid, 10000, Math.log(1.02 / 0.995))], prices, {
      feePct: 0.5, minLiquidity: 0, minHours: 1, minCrossings: 4, limit: 10,
    });
    expect(planFlip(f, new Map([[C, 5]]), prices)).toBeNull();
    expect(planFlip(f, new Map([[C, 31]]), prices)).toBeNull();
    expect(planFlip(f, new Map([[C, 32]]), prices)).toMatchObject({ spend: 32, buys: 5, end: 33, orders: 1 });
    expect(marketFlip(f, prices)).toMatchObject({ spend: 32, buys: 5, end: 33, orders: 31, mine: false });
    expect(marketFlip({ ...f, liquidity: 50 }, prices)).toBeNull();
  });
});
