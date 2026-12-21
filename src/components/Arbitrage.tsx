import { useMemo, useState } from "react";
import type { Cycle } from "../analytics/arbitrage";
import type { LoopPlan } from "../analytics/reach";
import { num, pct, rateText } from "../format";
import { nameOf } from "../names";
import type { MarketView } from "../useMarket";
import { Money } from "./Money";
import { ApplyBar, ArbSettingsPanel } from "./Fields";
import type { ArbSettings } from "../settings";
import { SearchBox, usePager, useSorted, useTypeToSearch } from "./table";

type Loop = Cycle & { plan: LoopPlan };
type LoopKey = "profit" | "worst" | "bottleneck" | "hops" | "gain";

export function CycleList({ v, cycles, paged }: { v: MarketView; cycles: Loop[]; paged?: boolean }) {
  const { sorted, Th } = useSorted<Loop, LoopKey>(
    cycles,
    (c, k) => (k === "gain" ? c.plan.gainDiv : k === "hops" ? c.edges.length : c[k]),
    { key: "gain", desc: true },
  );
  const pager = usePager(sorted.length, paged ? undefined : Infinity);
  if (!cycles.length)
    return <p className="muted">No loops clear the filters in this window. Try a longer window or a lower minimum volume.</p>;
  const name = (id: number) => nameOf(v.metaOf(id));
  return (
    <>
    <table>
      <thead>
        <tr>
          <Th k="hops" label="Loop" title="Sort by number of trades" />
          <Th k="profit" label="Profit" right />
          <Th k="worst" label="Range" right title="The loop if every step went one typical swing against you / for you. Sorts by the bad case." />
          <Th k="bottleneck" label="Bottleneck" right title="Smallest hop volume over the window" />
          <th title="With your own stock where you hold part of the loop; otherwise the market-wide figure. Both are capped at 10% of the thinnest market.">You / market</th>
          <Th k="gain" label="Your profit" right />
        </tr>
      </thead>
      <tbody>
        {sorted.slice(pager.start, pager.end).map((c) => {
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
                      {name(id)}
                    </span>
                  ))}
                </div>
                <div className="hops">
                  {edges.map((e, i) => (
                    <span key={i}>{rateText(e.mid, name(e.from), name(e.to))}</span>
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
                {c.plan.mine ? "" : "Market: "}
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
    <pager.Pager />
    </>
  );
}

export function Arbitrage({ v, settings, onSettings, pending, busy, onApply }: { v: MarketView; settings: ArbSettings; onSettings: (p: Partial<ArbSettings>) => void; pending: boolean; busy: boolean; onApply: () => void }) {
  const [query, setQuery, ref] = useTypeToSearch();
  const [hideSuspect, setHideSuspect] = useState(true);
  const [safeOnly, setSafeOnly] = useState(false);
  const [mineOnly, setMineOnly] = useState(false);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return v.cycles.filter(
      (c) =>
        (!hideSuspect || !c.suspect) &&
        (!safeOnly || c.worst > 0) &&
        (!mineOnly || c.plan.mine) &&
        (!q || c.path.some((id) => nameOf(v.metaOf(id)).toLowerCase().includes(q))),
    );
  }, [v, query, hideSuspect, safeOnly, mineOnly]);

  return (
    <section>
      <ApplyBar pending={pending} busy={busy} onApply={onApply} />
      <ArbSettingsPanel s={settings} onChange={onSettings} />
      <p className="muted">
        Every trade loop (up to 4 trades) that comes back with more than they started with, at the window's median prices and after the per-hop fee, ranked by what you would make from your own stock (or the market-wide figure when you hold none of it).
        Pairs priced far off the consensus (fat-finger fills, dumped markets) are dropped. These are leads to check on the exchange, not guaranteed fills.
      </p>
      <div className="row">
        <SearchBox query={query} setQuery={setQuery} inputRef={ref} placeholder="Filter by item…" count={shown.length} total={v.cycles.length} />
        <label title="Hide loops over 30% profit, which are almost always dumped markets">
          <input type="checkbox" checked={hideSuspect} onChange={(e) => setHideSuspect(e.target.checked)} /> Hide suspect
        </label>
        <label title="Only loops that start from something you hold">
          <input type="checkbox" checked={mineOnly} onChange={(e) => setMineOnly(e.target.checked)} /> Only mine
        </label>
        <label title="Only loops still profitable if every step goes one typical swing against you">
          <input type="checkbox" checked={safeOnly} onChange={(e) => setSafeOnly(e.target.checked)} /> Profitable in the bad case
        </label>
      </div>
      <CycleList v={v} cycles={shown} paged />
    </section>
  );
}
