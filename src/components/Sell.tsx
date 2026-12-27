import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { ItemId } from "../analytics/market";
import { planSelling } from "../analytics/selling";
import { orderText, pct } from "../format";
import { goldFee } from "../gold";
import { lookupNames, parseItemText } from "../itemText";
import { BASES, nameOf } from "../names";
import { useNativePaste } from "../nativePaste";
import type { SourceSettings } from "../settings";
import type { MarketView } from "../useMarket";
import { SourceSettingsPanel } from "./Fields";
import { Money } from "./Money";
import { useTradeable, VolumeCard } from "./tradeable";

interface Props {
  v: MarketView;
  settings: SourceSettings;
  onSettings: (p: Partial<SourceSettings>) => void;
  holdings: Record<string, number>;
  toggle: ReactNode;
}

export function Sell({ v, settings, onSettings, holdings, toggle }: Props) {
  const [pick, setPick] = useState("");
  const [have, setHave] = useState("1");
  const { list, byName } = useTradeable(v);
  const item = byName.get(pick.trim().toLowerCase());
  const qty = Number.isSafeInteger(Number(have)) && Number(have) > 0 ? Number(have) : 0;

  const choose = (text: string) => {
    setPick(text);
    const id = byName.get(text.trim().toLowerCase());
    const held = id === undefined ? 0 : holdings[v.metaOf(id)!];
    if (held) setHave(String(held));
  };

  const itemRef = useRef<HTMLInputElement>(null);
  const temporaryTarget = useNativePaste(itemRef);
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const stack = parseItemText(e.clipboardData?.getData("text/plain") ?? "")[0];
      if (!stack) {
        if (temporaryTarget.current) e.preventDefault();
        return; // Preserve ordinary text paste.
      }
      e.preventDefault();
      const names = lookupNames(stack);
      setPick(names.find((n) => byName.has(n.toLowerCase())) ?? names[0]);
      setHave(String(stack.qty));
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [byName, temporaryTarget]);

  const plan = useMemo(() => {
    if (item === undefined || !qty) return null;
    const targets = Object.values(BASES)
      .map((m) => v.idOf(m))
      .filter((x): x is ItemId => x !== undefined);
    return planSelling(v.market, v.values, item, qty, targets, {
      maxHops: settings.maxHops,
      feePct: settings.feePct,
      minLiquidity: settings.minLiquidityDiv,
      feeOf: (id) => goldFee(v.metaOf(id)),
    });
  }, [v, item, qty, settings.maxHops, settings.feePct, settings.minLiquidityDiv]);

  const show = (div: number) => <Money v={v} div={div} />;
  const name = (id: ItemId) => nameOf(v.metaOf(id));
  const itemValue = item !== undefined ? v.values.get(item) ?? 0 : 0;
  const best = plan?.options[0];
  const tone = (vs: number) => (vs >= -0.02 ? "good" : vs < -0.15 ? "bad" : "");

  return (
    <section>
      <div className="row">
        {toggle}
        <input ref={itemRef} list="tradeable-items" placeholder="Item to sell (or paste it from game)" value={pick} onChange={(e) => choose(e.target.value)} />
        <input type="number" min={1} value={have} onChange={(e) => setHave(e.target.value)} title="How many you're selling" />
        {!qty && <span className="warn">Enter a positive whole quantity.</span>}
        <datalist id="tradeable-items">
          {list.map((t) => (
            <option key={t.id} value={t.name} />
          ))}
        </datalist>
        {pick && item === undefined && <span className="muted small">No exchange market for that in this window.</span>}
        <SourceSettingsPanel s={settings} onChange={onSettings} />
      </div>

      {plan && item !== undefined && (
        <>
          <div className="cards">
            <div className="card">
              <small>Market value</small>
              <b>{show(itemValue)}</b>
              <span className="muted">
                each · total {show(itemValue * qty)}
              </span>
            </div>
            <div className="card">
              <small>Best sale</small>
              <b>{best ? show(best.valueDiv) : "-"}</b>
              {best && (
                <span className="muted">
                  in {name(best.target)} {"\u00b7"} {pct(best.vsMarket)} vs market
                </span>
              )}
            </div>
            <VolumeCard v={v} item={item} qty={qty} verb="sell" />
          </div>

          {!best ? (
            <p className="muted">
              {plan.minimum
                ? `No whole order fits ${qty.toLocaleString()} within the rounding limit. Smallest workable order: ${orderText(plan.minimum.route.path, plan.minimum.amounts, name)}`
                : "No route to Divine, Exalted or Chaos with these settings."}
            </p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Route</th>
                  <th className="r">You get</th>
                  <th className="r">Value</th>
                  <th className="r" title="Against the market value of what you sell">vs market</th>
                  <th className="r" title="Against the best single trade, per unit sold">vs direct</th>
                  <th className="r" title="Gold fee for this order">Gold</th>
                </tr>
              </thead>
              <tbody>
                {plan.options.slice(0, 10).map((o) => (
                  <tr key={o.route.path.join(">")} className={o.suspect ? "suspect" : ""}>
                    <td className="small">
                      {orderText(o.route.path, o.amounts, name)}
                      {o.left > 0 && <div className="muted">{o.left.toLocaleString()} left over</div>}
                      {o.suspect && <div className="warn">Too good: probably a thin market. Check it in game.</div>}
                    </td>
                    <td className="r">
                      {o.units.toLocaleString()} {name(o.target)}
                    </td>
                    <td className="r">{show(o.valueDiv)}</td>
                    <td className={`r ${tone(o.vsMarket)}`}>{pct(o.vsMarket)}</td>
                    <td className="r">{o.vsDirect === null ? "-" : pct(o.vsDirect)}</td>
                    <td className="r">{o.gold === null ? "?" : o.gold.toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </section>
  );
}
