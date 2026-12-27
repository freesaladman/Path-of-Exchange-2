import { describe, expect, it } from "vitest";
import { buildMarket, type Pair } from "./market";
import { planSelling } from "./selling";

const pair = (a: number, b: number, mid: number): Pair => ({
  a, b, volA: 1000, volB: 1000 * mid, lo: mid, hi: mid, mid,
  hours: 10, sigma: 0, stockA: 100, stockB: 100, crossings: 9,
});

// 1 = Divine, 2 = Exalted, 3 = Thing. Thing sells direct for 0.08 div, or for 40 ex = 0.1 div.
const market = buildMarket([pair(1, 2, 400), pair(3, 1, 0.08), pair(3, 2, 40)]);
const values = new Map([[1, 1], [2, 1 / 400], [3, 0.1]]);
const o = { maxHops: 3, feePct: 0, minLiquidity: 0, feeOf: () => 10 };

describe("planSelling", () => {
  it("ranks whole orders by value and compares them with the best single trade", () => {
    const { options, minimum } = planSelling(market, values, 3, 30, [1, 2], o);
    expect(minimum).toBeNull();
    // 1200 ex and the two-hop 3 div are worth the same: the single trade goes first.
    expect(options[0]).toMatchObject({ target: 2, amounts: [30, 1200], spend: 30, left: 0, units: 1200, gold: 12000, vsDirect: null });
    expect(options[0].vsMarket).toBeCloseTo(0);
    expect(options[1]).toMatchObject({ target: 1, amounts: [30, 1200, 3] });
    expect(options[1].vsDirect).toBeCloseTo(0);
    const direct = options.find((x) => x.target === 1 && x.route.edges.length === 1)!;
    expect(direct).toMatchObject({ amounts: [25, 2], left: 5, vsDirect: null });
    expect(direct.vsMarket).toBeCloseTo(-0.2);
  });

  it("leaves out the item itself as a target and unknown gold fees", () => {
    const { options } = planSelling(market, values, 2, 400, [1, 2], { ...o, feeOf: () => null });
    expect(options.every((x) => x.target === 1 && x.gold === null)).toBe(true);
  });

  it("returns the smallest workable order when nothing fits", () => {
    const { options, minimum } = planSelling(market, values, 3, 5, [1], { ...o, maxHops: 1 });
    expect(options).toHaveLength(0);
    expect(minimum?.amounts).toEqual([25, 2]);
  });
});
