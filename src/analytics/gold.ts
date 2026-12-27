// The exchange charges gold on every trade, per unit received.
import type { ItemId } from "./market";

export interface GoldCost {
  /** Total gold for the order; null if any received item's fee is unknown. */
  gold: number | null;
  /** Divines of profit per 10k gold. */
  perGold: number | null;
}

/** Gold for a whole order: each hop pays for the units it receives. */
export function orderGold(path: ItemId[], amounts: number[], feeOf: (id: ItemId) => number | null): number | null {
  let total = 0;
  for (let i = 1; i < path.length; i++) {
    const fee = feeOf(path[i]);
    if (fee === null) return null;
    total += amounts[i] * fee;
  }
  return total;
}

export const perTenThousandGold = (profitDiv: number, gold: number | null) => (gold ? (profitDiv / gold) * 10_000 : null);
