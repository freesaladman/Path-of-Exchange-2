import type { Flip } from "../analytics/flips";
import type { FlipPlan } from "../analytics/reach";
import { limitText, num, pct } from "../format";
import { Money } from "./Money";
import { nameOf } from "../names";
import type { MarketView } from "../useMarket";
import { useMemo } from "react";
import { FlipSettingsPanel } from "./Fields";
import type { FlipSettings } from "../settings";
import { SearchBox, usePager, useSorted, useTypeToSearch } from "./table";

type FlipRow = Flip & { plan: FlipPlan };
type FlipKey = "pair" | "net" | "range" | "liquidity" | "activity" | "gain";

export function FlipList({ v, flips, paged }: { v: MarketView; flips: FlipRow[]; paged?: boolean }) {
  const { sorted, Th } = useSorted<FlipRow, FlipKey>(
    flips,
    (f, k) => (k === "gain" ? f.plan.gainDiv : k === "pair" ? nameOf(v.metaOf(f.pair.a)) + nameOf(v.metaOf(f.pair.b)) : f[k]),
    { key: "gain", desc: true },
  );
  const pager = usePager(sorted.length, paged ? undefined : Infinity);
  if (v.hours < 2) return <p className="muted">Flips need a window of at least a few hours to measure price swings.</p>;
  if (!flips.length) return <p className="muted">No flips your stacks can make clear the filters in this window.</p>;
  return (
    <>
    <table>
      <thead>
        <tr>
          <Th k="pair" label="Pair" />
          <th title="Place your buy at this price or lower. Anything cheaper is a better fill, so a rate well under this is a strong signal to place the order.">Buy at</th>
          <th title="Place your sell at this price or higher.">Sell at</th>
          <Th k="net" label="Net" right title="Typical round-trip after two hops of fees" />
          <Th k="range" label="Range" right title="Lowest to highest hourly price in the window, including one-offs and drift" />
          <Th k="liquidity" label="Volume" right />
          <Th k="activity" label="Active" right />
          <th title="From your side of the pair, capped at 10% of the market">You</th>
          <Th k="gain" label="Your profit" right />
        </tr>
      </thead>
      <tbody>
        {sorted.slice(pager.start, pager.end).map((f) => {
          const a = nameOf(v.metaOf(f.pair.a));
          const b = nameOf(v.metaOf(f.pair.b));
          const s = Math.exp(f.pair.sigma);
          // Buying B with A: a "low" price for B means more B per A.
          return (
            <tr key={`${f.pair.a}-${f.pair.b}`}>
              <td>
                {a} / {b}
              </td>
              <td className="small">{limitText(f.pair.mid * s, a, b, "buy")}</td>
              <td className="small">{limitText(f.pair.mid / s, a, b, "sell")}</td>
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
    <pager.Pager />
    </>
  );
}

export function Flips({ v, settings, onSettings }: { v: MarketView; settings: FlipSettings; onSettings: (p: Partial<FlipSettings>) => void }) {
  const [query, setQuery, ref] = useTypeToSearch();
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return v.flips.filter((f) => !q || [f.pair.a, f.pair.b].some((id) => nameOf(v.metaOf(id)).toLowerCase().includes(q)));
  }, [v, query]);
  const panel = <FlipSettingsPanel s={settings} onChange={onSettings} />;
  if (!v.held.size)
    return (
      <section>
        {panel}
        <p className="muted">Flips are limited to what you hold. Add holdings on the Portfolio tab first.</p>
      </section>
    );
  return (
    <section>
      {panel}
      <p className="muted">
        Pairs involving something you hold whose hourly price swings enough to buy low and sell back high on the same pair. "Buy at" is a ceiling: place your A→B order at that price or lower (the in-game rate is often a bit lower, which is better). "Sell at" is a floor for your B→A order. Only flips your stack can make, where the price really goes back and forth (a single dip that recovered doesn't count), ranked by your expected profit.
      </p>
      <div className="row">
        <SearchBox query={query} setQuery={setQuery} inputRef={ref} placeholder="Filter by item…" count={shown.length} total={v.flips.length} />
      </div>
      <FlipList v={v} flips={shown} paged />
    </section>
  );
}
