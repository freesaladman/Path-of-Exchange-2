import { describe, expect, it } from "vitest";
import { goldFee } from "../gold";
import { BASES } from "../names";
import { parseSettings } from "../settings";
import { orderGold, perTenThousandGold } from "./gold";

describe("gold", () => {
  const fees = new Map([[1, 100], [2, 20]]);
  const feeOf = (id: number) => fees.get(id) ?? null;

  it("charges every hop for the units received", () => {
    expect(orderGold([1, 2, 1], [3, 50, 4], feeOf)).toBe(50 * 20 + 4 * 100);
  });

  it("is unknown when any received item has no fee", () => {
    expect(orderGold([1, 9, 1], [3, 50, 4], feeOf)).toBeNull();
    // The item you start with is only spent.
    expect(orderGold([9, 2], [3, 50], feeOf)).toBe(1000);
  });

  it("gives profit per 10k gold", () => {
    expect(perTenThousandGold(2, 5000)).toBe(4);
    expect(perTenThousandGold(2, null)).toBeNull();
  });

  it("looks fees up by item id", () => {
    expect(goldFee(BASES.divine)).toBeGreaterThan(0);
    expect(goldFee("Metadata/Items/Nope")).toBeNull();
  });

  it("loads old settings with no gold threshold", () => {
    const s = parseSettings(JSON.stringify({ arb: { feePct: 1 }, flip: { feePct: 1 } }));
    expect([s.arb.minPerGoldEx, s.flip.minPerGoldEx]).toEqual([0, 0]);
  });
});
