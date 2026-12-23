import type { Flip } from "../analytics/flips";
import { MAX_ROUNDING_LOSS } from "../analytics/orders";
import type { FlipPlan } from "../analytics/reach";
import { limitText, pct } from "../format";
import { Money } from "./Money";
import { nameOf } from "../names";
import type { MarketView } from "../useMarket";
import { useMemo, useState } from "react";
import { ApplyBar, FlipSettingsPanel } from "./Fields";
import type { FlipSettings } from "../settings";
import { SearchBox, usePager, useSorted, useTypeToSearch } from "./table";

type FlipRow = Flip & { plan: FlipPlan };
type FlipKey = "pair" | "net" | "range" | "liquidity" | "activity" | "gain";

export function FlipList({ v, flips, paged }: { v: MarketView; flips: FlipRow[]; paged?: boolean }) {
  const { sorted, Th } = useSorted<FlipRow, FlipKey>(
    flips,
    (f, k) => (k === "gain" ? f.plan.gainDiv : k === "net" ? f.plan.net : k === "pair" ? nameOf(v.metaOf(f.pair.a)) + nameOf(v.metaOf(f.pair.b)) : f[k]),
    { key: "gain", desc: true },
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
          <Th k="net" label="Net" right title="Return on the minimum order after fees and whole-unit rounding" />
          <Th k="range" label="Range" right title="Lowest to highest hourly price in the window, including one-offs and drift" />
          <Th k="liquidity" label="Volume" right />
          <Th k="activity" label="Active" right />
          <th title="Smallest profitable whole order at the target rates.">Minimum order</th>
          <Th k="gain" label="Est. profit" right title="Total for complete orders within your stack or the market estimate, capped at 10% of volume" />
        </tr>
      </thead>
      <tbody>
        {sorted.slice(pager.start, pager.end).map((f) => {
          const a = nameOf(v.metaOf(f.pair.a));
          const b = nameOf(v.metaOf(f.pair.b));
          const s = Math.exp(f.pair.sigma);
          const { side, other, spend, buys, end, mine, orders } = f.plan;
          const start = nameOf(v.metaOf(side));
          return (
            <tr key={`${f.pair.a}-${f.pair.b}`}>
              <td>
                {a} / {b}
              </td>
              <td className="small">{limitText(f.pair.mid * s, a, b, "buy")}</td>
              <td className="small">{limitText(f.pair.mid / s, a, b, "sell")}</td>
              <td className="r good">{pct(f.plan.net)}</td>
              <td className="r muted">{pct(f.range, 0)}</td>
              <td className="r">
                <Money v={v} div={f.liquidity} />
              </td>
              <td className="r muted">{Math.round(f.activity * 100)}%</td>
              <td className="small">
                {spend.toLocaleString()} {start} → {buys.toLocaleString()} {nameOf(v.metaOf(other))}
                <div className="muted">Back to {end.toLocaleString()} {start}</div>
              </td>
              <td className="r good">
                <Money v={v} div={f.plan.gainDiv} />
                <div className="small muted">{mine ? "Yours" : "Market"} · {orders.toLocaleString()}×</div>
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
      <FlipSettingsPanel s={settings} onChange={onSettings} />
      <p className="muted">
        Buy at or below the ceiling and sell at or above the floor. If the order starts with the second item, sell first.
        Minimum orders must earn at least one whole unit after fees and lose at most {MAX_ROUNDING_LOSS * 100}% of the expected return to rounding.
        Estimated profit counts complete orders your stack can fund, or uses market volume when your stack cannot fund one. Both are capped at 10% of volume.
      </p>
      <div className="row">
        <SearchBox query={query} setQuery={setQuery} inputRef={ref} placeholder="Filter by item…" count={shown.length} total={v.flips.length} />
        <label title="Only flips where your stack can fund the minimum order">
          <input type="checkbox" checked={mineOnly} onChange={(e) => setMineOnly(e.target.checked)} /> Only mine
        </label>
      </div>
      <FlipList v={v} flips={shown} paged />
    </section>
  );
}
