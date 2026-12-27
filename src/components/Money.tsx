import type { GoldCost } from "../analytics/gold";
import { num } from "../format";
import type { MarketView } from "../useMarket";

type Unit = { key: "div" | "ex" | "c"; cls: string; worth: number };

/** Green / yellow / blue, most valuable unit first (so Chaos comes before Exalted while it's worth more). */
function units(rates?: { ex: number; c: number }): Unit[] {
  const all: Unit[] = [
    { key: "div", cls: "m-div", worth: 1 },
    { key: "ex", cls: "m-ex", worth: rates?.ex ?? 0 },
    { key: "c", cls: "m-c", worth: rates?.c ?? 0 },
  ];
  return rates ? all.sort((a, b) => b.worth - a.worth) : all;
}

/** One amount shown in Divine, Exalted and Chaos side by side, most valuable unit first. */
export function Money({ v, div }: { v: MarketView; div: number }) {
  const { ex, c } = v.rates;
  const amount = { div, ex: div / ex, c: div / c };
  return (
    <span className="money" title={`${num(div)} div · ${num(div / ex)} ex · ${num(div / c)} c`}>
      {units(v.rates).map((u) => (
        <span key={u.key} className={u.cls}>
          {num(amount[u.key])}
        </span>
      ))}
    </span>
  );
}

export const GOLD_TITLE = "Gold fee for the minimum order, then the profit that order makes per 10k gold. Sorts by profit per 10k gold.";

/** For Buy and Sell, where the gain is against market value rather than a round trip. */
export const GAIN_GOLD_TITLE = "Gold fee, then the gain per 10k gold: divines of value received minus divines of market value spent. Can be negative.";

/** Table cell contents for the Gold column. */
export function Gold({ v, cost }: { v: MarketView; cost: GoldCost }) {
  if (cost.gold === null || cost.perGold === null) return <>?</>;
  return (
    <>
      {cost.gold.toLocaleString()}
      <div className="muted small">
        <Money v={v} div={cost.perGold} /> / 10k
      </div>
    </>
  );
}

/** Colour key for the three units, in the same order as the amounts. */
export function MoneyLegend({ rates }: { rates?: { ex: number; c: number } }) {
  return (
    <span className="money legend">
      {units(rates).map((u) => (
        <span key={u.key} className={u.cls}>
          {u.key}
        </span>
      ))}
    </span>
  );
}
