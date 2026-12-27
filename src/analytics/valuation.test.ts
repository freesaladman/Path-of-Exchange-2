import { expect, it } from "vitest";
import { buildMarket, withoutOutliers, type Pair } from "./market";
import { valueAll } from "./valuation";

const pair = (a: number, b: number, mid: number, volA: number): Pair => ({
  a, b, volA, volB: volA * mid, lo: mid, hi: mid, mid,
  hours: 6, sigma: 0, stockA: 100, stockB: 100, crossings: 9,
});

it("lets one deep market outvote many tiny ones", () => {
  // Item 2 trades all day at 0.36 div. Items 10-39 each swapped a few of it at a far worse rate.
  const junk = Array.from({ length: 30 }, (_, i) => i + 10);
  const market = buildMarket([
    pair(2, 1, 0.36, 100_000),
    ...junk.map((id) => pair(id, 1, 0.1, 1000)),
    ...junk.map((id) => pair(2, id, 2, 20)),
  ]);
  const values = valueAll(market, 1);
  expect(values.get(2)).toBeCloseTo(0.36);
  expect(withoutOutliers(market, values).pairs).toContain(market.pairs[0]);
});
