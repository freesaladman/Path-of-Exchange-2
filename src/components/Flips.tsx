import type { Flip } from "../analytics/flips";
import type { FlipPlan } from "../analytics/reach";
import { num, pct, rateText } from "../format";
import { Money } from "./Money";
import { nameOf } from "../names";
import type { MarketView } from "../useMarket";

export function FlipList({ v, flips }: { v: MarketView; flips: (Flip & { plan: FlipPlan })[] }) {
  if (v.hours < 2) return <p className="muted">Flips need a window of at least a few hours to measure price swings.</p>;
  if (!flips.length) return <p className="muted">No flips your stacks can make clear the filters in this window.</p>;
  return (
    <table>
      <thead>
        <tr>
          <th>Pair</th>
          <th title="Buy about here (one std dev below the average)">Buy at</th>
          <th title="Sell about here (one std dev above)">Sell at</th>
          <th className="r" title="Typical round-trip after two hops of fees">Net</th>
          <th className="r" title="Lowest to highest hourly price in the window, including drift">Range</th>
          <th className="r">Volume</th>
          <th className="r">Active</th>
          <th title="From your side of the pair, capped at 10% of the market">You</th>
          <th className="r">Your profit</th>
        </tr>
      </thead>
      <tbody>
        {flips.map((f) => {
          const a = nameOf(v.metaOf(f.pair.a));
          const b = nameOf(v.metaOf(f.pair.b));
          const s = Math.exp(f.pair.sigma);
          // Buying B with A: a "low" price for B means more B per A.
          return (
            <tr key={`${f.pair.a}-${f.pair.b}`}>
              <td>
                {a} / {b}
              </td>
              <td className="small">{rateText(f.pair.mid * s, a, b)}</td>
              <td className="small">{rateText(f.pair.mid / s, a, b)}</td>
              <td className="r good">{pct(f.net)}</td>
              <td className="r muted">{pct(f.range, 0)}</td>
              <td className="r">
                <Money v={v} div={f.liquidity} />
              </td>
              <td className="r muted">{Math.round(f.activity * 100)}%</td>
              <td className="small">
                Spend {num(f.plan.spend)} {nameOf(v.metaOf(f.plan.side))} on ~{num(f.plan.buys)} {nameOf(v.metaOf(f.plan.other))}
              </td>
              <td className="r good">
                <Money v={v} div={f.plan.gainDiv} />
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function Flips({ v }: { v: MarketView }) {
  if (!v.held.size) return <p className="muted">Flips are limited to what you hold. Add holdings on the Portfolio tab first.</p>;
  return (
    <section>
      <p className="muted">
        Pairs involving something you hold whose hourly price swings enough to buy low and sell back high on the same pair. "Buy at" places your A→B order when B is cheap;
        "Sell at" places B→A when B is dear. Only flips your stack can make, ranked by your expected profit.
      </p>
      <FlipList v={v} flips={v.flips} />
    </section>
  );
}
