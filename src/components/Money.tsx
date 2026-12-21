import { num } from "../format";
import type { MarketView } from "../useMarket";

/** One amount shown in Divine, Exalted and Chaos side by side (green / yellow / blue). */
export function Money({ v, div }: { v: MarketView; div: number }) {
  const { ex, c } = v.rates;
  return (
    <span className="money" title={`${num(div)} div · ${num(div / ex)} ex · ${num(div / c)} c`}>
      <span className="m-div">{num(div)}</span>
      <span className="m-ex">{num(div / ex)}</span>
      <span className="m-c">{num(div / c)}</span>
    </span>
  );
}

/** Colour key for the three units. */
export function MoneyLegend() {
  return (
    <span className="money legend">
      <span className="m-div">div</span>
      <span className="m-ex">ex</span>
      <span className="m-c">c</span>
    </span>
  );
}
