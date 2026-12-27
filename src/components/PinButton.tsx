import { createContext, useContext } from "react";
import type { PinDraft } from "../analytics/pins";
import type { ItemId } from "../analytics/market";
import type { MarketView } from "../useMarket";

export const PinContext = createContext<(draft: PinDraft) => void>(() => {});

export const metasOf = (v: MarketView, path: ItemId[]) => path.map((id) => v.metaOf(id)!);

/** Deliberately has no "pinned" state: the row is recalculated on the fly, the pin isn't. */
export function PinButton({ draft }: { draft: () => PinDraft }) {
  const pin = useContext(PinContext);
  return (
    <button className="pin" title="Pin this trade as it is now" aria-label="Pin this trade" onClick={() => pin(draft())}>
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 17v5M9 3h6l-1 7 4 4H6l4-4z" />
      </svg>
    </button>
  );
}
