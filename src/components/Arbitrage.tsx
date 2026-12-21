import type { Cycle } from "../analytics/arbitrage";
import type { LoopPlan } from "../analytics/reach";
import { num, pct, rateText } from "../format";
import { Money } from "./Money";
import { nameOf } from "../names";
import type { MarketView } from "../useMarket";

export function CycleList({ v, cycles }: { v: MarketView; cycles: (Cycle & { plan: LoopPlan })[] }) {
  if (!cycles.length)
    return <p className="muted">No loops you can start with what you hold clear the filters in this window. Try a longer window or a lower minimum volume.</p>;
  const name = (id: number) => nameOf(v.metaOf(id));
  return (
    <table>
      <thead>
        <tr>
          <th>Loop</th>
          <th className="r">Profit</th>
          <th className="r" title="Same loop at the worst / best hourly price each hop saw in the window">Range</th>
          <th className="r" title="Smallest hop volume over the window">Bottleneck</th>
          <th title="Starting from your own stock, capped at 10% of the thinnest market">You</th>
          <th className="r">Your profit</th>
        </tr>
      </thead>
      <tbody>
        {cycles.map((c) => {
          // Show the loop from the item you start with.
          const k = c.edges.findIndex((e) => e.from === c.plan.start);
          const edges = [...c.edges.slice(k), ...c.edges.slice(0, k)];
          return (
          <tr key={c.path.join(">")} className={c.suspect ? "suspect" : ""}>
            <td>
              <div className="path">
                {c.plan.path.map((id, i) => (
                  <span key={i}>
                    {i > 0 && <span className="arrow">→</span>}
                    {nameOf(v.metaOf(id))}
                  </span>
                ))}
              </div>
              <div className="hops">
                {edges.map((e, i) => (
                  <span key={i}>{rateText(e.mid, nameOf(v.metaOf(e.from)), nameOf(v.metaOf(e.to)))}</span>
                ))}
              </div>
              {c.suspect && <div className="warn">Too good: probably a thin market someone dumped into. Check it in game.</div>}
            </td>
            <td className="r good">{pct(c.profit)}</td>
            <td className="r muted">
              {pct(c.worst, 0)} … {pct(c.best, 0)}
            </td>
            <td className="r">
              <Money v={v} div={c.bottleneck} />
            </td>
            <td className="small">
              Put in {num(c.plan.spend)} {name(c.plan.start)}, get back {num(c.plan.end)}
            </td>
            <td className="r good">
              <Money v={v} div={c.plan.gainDiv} />
            </td>
          </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function Arbitrage({ v }: { v: MarketView }) {
  if (!v.held.size) return <p className="muted">Loops are limited to what you hold. Add holdings on the Portfolio tab first.</p>;
  return (
    <section>
      <p className="muted">
        Trade loops through at least one item you hold that come back with more than they started with, at the window mean price and after the per-hop fee. Only loops you can start with your own stock, ranked by your profit.
        Pairs priced far off the consensus (fat-finger fills, dumped markets) are dropped. Prices are hourly means, so treat these as leads to check on the exchange, not guaranteed fills.
      </p>
      <CycleList v={v} cycles={v.cycles} />
    </section>
  );
}
