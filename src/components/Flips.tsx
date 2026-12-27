import type { Flip } from "../analytics/flips";
import type { FlipPlan } from "../analytics/reach";
import type { GoldCost } from "../analytics/gold";
import { limitText, pct } from "../format";
import { Gold, GOLD_TITLE, Money } from "./Money";
import { metasOf, PinButton } from "./PinButton";
import { nameOf } from "../names";
import type { MarketView } from "../useMarket";
import { useMemo, useState } from "react";
import { ApplyBar, FlipSettingsPanel } from "./Fields";
import type { FlipSettings } from "../settings";
import { SearchBox, usePager, useSorted, useTypeToSearch } from "./table";

type FlipRow = Flip & { plan: FlipPlan & GoldCost };
type FlipKey = "pair" | "net" | "liquidity" | "gold";

export function FlipList({ v, flips, paged }: { v: MarketView; flips: FlipRow[]; paged?: boolean }) {
  const { sorted, Th } = useSorted<FlipRow, FlipKey>(
    flips,
    (f, k) => (k === "net" ? f.plan.net : k === "gold" ? f.plan.perGold : k === "pair" ? nameOf(v.metaOf(f.pair.a)) + nameOf(v.metaOf(f.pair.b)) : f.liquidity),
    { key: "net", desc: true },
  );
  const pager = usePager(sorted.length, paged ? undefined : Infinity);
  if (v.hours < 2) return <p className="muted">Flips need a window of at least a few hours to measure price swings.</p>;
  if (!flips.length) return <p className="muted">No flips clear the filters in this window.</p>;
  return (
    <>
    <table>
      <thead>
        <tr>
          <Th k="pair" label="Pair" />
          <th title="Place your buy at this price or lower. Anything cheaper is a better fill, so a rate well under this is a strong signal to place the order.">Buy at</th>
          <th title="Place your sell at this price or higher.">Sell at</th>
          <Th k="net" label="Net" right title="Return on the minimum order after slippage and whole-unit rounding" />
          <Th k="liquidity" label="Volume" right />
          <th title="Smallest profitable whole order at the target rates.">Minimum order</th>
          <Th k="gold" label="Gold" right title={GOLD_TITLE} />
          <th />
        </tr>
      </thead>
      <tbody>
        {sorted.slice(pager.start, pager.end).map((f) => {
          const a = nameOf(v.metaOf(f.pair.a));
          const b = nameOf(v.metaOf(f.pair.b));
          const s = Math.exp(f.pair.sigma);
          const { side, other, spend, buys, end } = f.plan;
          const start = nameOf(v.metaOf(side));
          return (
            <tr key={`${f.pair.a}-${f.pair.b}`}>
              <td>
                {a} / {b}
              </td>
              <td className="small">{limitText(f.pair.mid * s, a, b, "buy")}</td>
              <td className="small">{limitText(f.pair.mid / s, a, b, "sell")}</td>
              <td className="r good">{pct(f.plan.net)}</td>
              <td className="r">
                <Money v={v} div={f.liquidity} />
              </td>
              <td className="small">
                {spend.toLocaleString()} {start} → {buys.toLocaleString()} {nameOf(v.metaOf(other))}
                <div className="muted">Back to {end.toLocaleString()} {start}</div>
              </td>
              <td className="r">
                <Gold v={v} cost={f.plan} />
              </td>
              <td className="r">
                <PinButton
                  draft={() => {
                    // The limits shown above, in the direction this order trades.
                    const [high, low] = [f.pair.mid * s, f.pair.mid / s];
                    const rates = side === f.pair.a ? [high, 1 / low] : [1 / low, high];
                    return { kind: "flip", path: metasOf(v, [side, other, side]), amounts: [spend, buys, end], rates, gold: f.plan.gold };
                  }}
                />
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

export function Flips({ v, settings, onSettings, pending, busy, onApply }: { v: MarketView; settings: FlipSettings; onSettings: (p: Partial<FlipSettings>) => void; pending: boolean; busy: boolean; onApply: () => void }) {
  const [query, setQuery, ref] = useTypeToSearch();
  const [mineOnly, setMineOnly] = useState(false);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return v.flips.filter((f) => (!mineOnly || f.plan.mine) && (!q || [f.pair.a, f.pair.b].some((id) => nameOf(v.metaOf(id)).toLowerCase().includes(q))));
  }, [v, query, mineOnly]);
  return (
    <section>
      <ApplyBar pending={pending} busy={busy} onApply={onApply} />
      <div className="row">
        <SearchBox query={query} setQuery={setQuery} inputRef={ref} placeholder="Filter by item…" count={shown.length} total={v.flips.length} />
        <label title="Only flips where your stack can fund the minimum order">
          <input type="checkbox" checked={mineOnly} onChange={(e) => setMineOnly(e.target.checked)} /> Only mine
        </label>
        <FlipSettingsPanel s={settings} onChange={onSettings} />
      </div>
      <FlipList v={v} flips={shown} paged />
    </section>
  );
}
