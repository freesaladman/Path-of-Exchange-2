// What Buy and Sell share: the item picker's choices, the suspect warning and the volume card.
import { useMemo } from "react";
import type { ItemId } from "../analytics/market";
import { num } from "../format";
import { nameOf } from "../names";
import type { MarketView } from "../useMarket";

/** Only items that actually traded in this window can be bought or sold. */
export function useTradeable(v: MarketView) {
  const list = useMemo(
    () =>
      [...v.values.keys()]
        .map((id) => ({ id, name: nameOf(v.metaOf(id)) }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [v],
  );
  const byName = useMemo(() => new Map(list.map((t) => [t.name.toLowerCase(), t.id])), [list]);
  return { list, byName };
}

export const SuspectWarn = () => <div className="warn">Too good: probably a thin market. Check it in game.</div>;

export function VolumeCard({ v, item, qty, verb }: { v: MarketView; item: ItemId; qty: number; verb: "buy" | "sell" }) {
  // Units of the item traded per hour across all its markets in the window.
  const perHour = (v.market.out.get(item) ?? []).reduce((s, e) => s + e.volFrom, 0) / v.hours;
  const big = qty > perHour * 0.25;
  return (
    <div className="card">
      <small>Traded per hour</small>
      <b>{num(perHour)}</b>
      <span className={big ? "warn" : "muted"}>{big ? `Big order for this market: ${verb} over several hours` : "Plenty of volume"}</span>
    </div>
  );
}
