import { describe, expect, it } from "vitest";
import { change, parsePins, reprice, type Pin } from "./pins";

const pin = (draft: Partial<Pin>): Pin => ({
  id: "1", pinnedAt: 0, league: "L", window: "24h", dataTo: 0, feePct: 0,
  kind: "loop", path: ["a", "b", "a"], amounts: [100, 200, 110], rates: [2, 0.55], gold: null, ...draft,
});
const at = (rates: Record<string, number>) => (from: string, to: string) => rates[from + to];

describe("reprice", () => {
  it("runs the same loop stack through today's prices", () => {
    const p = pin({});
    const now = reprice(p, at({ ab: 2, ba: 0.5 }))!;
    expect(now.amount).toBe(100);
    expect(change(p, now)).toBeCloseTo(100 / 110 - 1);
  });

  it("is unchanged when prices are", () => {
    const p = pin({});
    expect(change(p, reprice(p, at({ ab: 2, ba: 0.55 }))!)).toBe(0);
  });

  it("applies the pinned slippage", () => {
    expect(reprice(pin({ feePct: 10 }), at({ ab: 2, ba: 0.55 }))!.amount).toBe(89);
  });

  it("prices the same quantity for a buy, where paying more is worse", () => {
    const p = pin({ kind: "buy", path: ["a", "b"], amounts: [100, 5], rates: [0.05] });
    const now = reprice(p, at({ ab: 0.04 }))!;
    expect(now.amount).toBe(125);
    expect(change(p, now)).toBeCloseTo(-0.2);
  });

  it("sells a filled flip back at today's price", () => {
    const p = pin({ kind: "flip", amounts: [100, 200, 120], rates: [2, 0.6] });
    expect(reprice(p, at({ ab: 1.9, ba: 0.55 }))!.amount).toBe(110);
  });

  it("gives nothing when a hop has no price", () => {
    expect(reprice(pin({}), at({ ab: 2 }))).toBeNull();
  });
});

describe("parsePins", () => {
  it("drops junk", () => {
    expect(parsePins(undefined)).toEqual([]);
    expect(parsePins("{")).toEqual([]);
    expect(parsePins(JSON.stringify([pin({}), null, {}]))).toHaveLength(1);
  });
});
