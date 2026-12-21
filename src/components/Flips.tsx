import type { Flip } from "../analytics/flips";
import { num, pct, rateText } from "../format";
import { nameOf } from "../names";
import type { MarketView } from "../useMarket";

export function FlipList({ v, flips, unit }: { v: MarketView; flips: Flip[]; unit: string }) {
  if (v.hours < 2) return <p className="muted">Flips need a window of at least a few hours to measure price swings.</p>;
  if (!flips.length) return <p className="muted">No pairs clear the filters in this window.</p>;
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
                {num(f.liquidity / v.baseInDiv)} {unit}
              </td>
              <td className="r muted">{Math.round(f.activity * 100)}%</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function Flips({ v, unit }: { v: MarketView; unit: string }) {
  if (!v.held.size) return <p className="muted">Flips are limited to what you hold. Add holdings on the Portfolio tab first.</p>;
  return (
    <section>
      <p className="muted">
        Pairs involving something you hold whose hourly price swings enough to buy low and sell back high on the same pair. "Buy at" places your A→B order when B is cheap;
        "Sell at" places B→A when B is dear. Ranked by net swing x volume.
      </p>
      <FlipList v={v} flips={v.flips} unit={unit} />
    </section>
  );
}
