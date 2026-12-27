import { useMemo, useState } from "react";
import type { Cycle } from "../analytics/arbitrage";
import type { LoopPlan } from "../analytics/reach";
import type { GoldCost } from "../analytics/gold";
import { orderText, pct, rateText } from "../format";
import { nameOf } from "../names";
import type { MarketView } from "../useMarket";
import { Gold, GOLD_TITLE } from "./Money";
import { metasOf, PinButton } from "./PinButton";
import { ApplyBar, ArbSettingsPanel } from "./Fields";
import type { ArbSettings } from "../settings";
import { SearchBox, usePager, useSorted, useTypeToSearch } from "./table";

type Loop = Cycle & { plan: LoopPlan & GoldCost };
type LoopKey = "profit" | "hops" | "gold";

export function CycleList({ v, cycles, paged }: { v: MarketView; cycles: Loop[]; paged?: boolean }) {
  const { sorted, Th } = useSorted<Loop, LoopKey>(
    cycles,
    (c, k) => (k === "hops" ? c.edges.length : k === "gold" ? c.plan.perGold : c.plan.net),
    { key: "profit", desc: true },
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
          <th title="Smallest profitable whole order for this starting item, after slippage.">Minimum order</th>
          <Th k="gold" label="Gold" right title={GOLD_TITLE} />
          <th />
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
              <td className="r good">{pct(c.plan.net)}</td>
              <td className="small">
                {orderText(c.plan.path, c.plan.amounts, name)}
              </td>
              <td className="r">
                <Gold v={v} cost={c.plan} />
              </td>
              <td className="r">
                <PinButton draft={() => ({ kind: "loop", path: metasOf(v, c.plan.path), amounts: c.plan.amounts, rates: edges.map((e) => e.mid), gold: c.plan.gold })} />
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
        (!safeOnly || c.plan.worst > 0) &&
        (!mineOnly || c.plan.mine) &&
        (!q || c.path.some((id) => nameOf(v.metaOf(id)).toLowerCase().includes(q))),
    );
  }, [v, query, hideSuspect, safeOnly, mineOnly]);

  return (
    <section>
      <ApplyBar pending={pending} busy={busy} onApply={onApply} />
      <div className="row">
        <SearchBox query={query} setQuery={setQuery} inputRef={ref} placeholder="Filter by item…" count={shown.length} total={v.cycles.length} />
        <label title="Hide loops above the suspect cutoff, which are almost always dumped markets">
          <input type="checkbox" checked={hideSuspect} onChange={(e) => setHideSuspect(e.target.checked)} /> Hide suspect
        </label>
        <label title="Only loops that start from something you hold">
          <input type="checkbox" checked={mineOnly} onChange={(e) => setMineOnly(e.target.checked)} /> Only mine
        </label>
        <label title="Only loops still profitable if every step goes one typical swing against you">
          <input type="checkbox" checked={safeOnly} onChange={(e) => setSafeOnly(e.target.checked)} /> Profitable in the bad case
        </label>
        <ArbSettingsPanel s={settings} onChange={onSettings} />
      </div>
      <CycleList v={v} cycles={shown} paged />
    </section>
  );
}
