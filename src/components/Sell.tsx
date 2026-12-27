import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { ItemId } from "../analytics/market";
import { perTenThousandGold } from "../analytics/gold";
import { directSales, planSelling, type SellOption } from "../analytics/selling";
import { orderText, pct } from "../format";
import { goldFee } from "../gold";
import { lookupNames, parseItemText } from "../itemText";
import { BASES, nameOf } from "../names";
import { useNativePaste } from "../nativePaste";
import type { SourceSettings } from "../settings";
import type { MarketView } from "../useMarket";
import { SourceSettingsPanel } from "./Fields";
import { GAIN_GOLD_TITLE, Gold, Money } from "./Money";
import { metasOf, PinButton } from "./PinButton";
import { SuspectWarn, useTradeable, VolumeCard } from "./tradeable";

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
    const targets = [BASES.divine, BASES.chaos, BASES.exalted]
      .map((m) => v.idOf(m))
      .filter((x): x is ItemId => x !== undefined);
    const o = {
      maxHops: settings.maxHops,
      feePct: settings.feePct,
      minLiquidity: settings.minLiquidityDiv,
      suspectPct: settings.suspectPct,
      feeOf: (id: ItemId) => goldFee(v.metaOf(id)),
    };
    return { ...planSelling(v.market, v.values, item, qty, targets, o), direct: directSales(v.market, v.values, item, qty, targets, o) };
  }, [v, item, qty, settings.maxHops, settings.feePct, settings.minLiquidityDiv, settings.suspectPct]);

  const show = (div: number) => <Money v={v} div={div} />;
  const name = (id: ItemId) => nameOf(v.metaOf(id));
  const itemValue = item !== undefined ? v.values.get(item) ?? 0 : 0;
  const best = plan?.options[0];
  const draft = (o: SellOption) => () => ({
    kind: "sell" as const, path: metasOf(v, o.route.path), amounts: o.amounts, rates: o.route.edges.map((e) => e.mid), gold: o.gold,
  });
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
              <small>Best route</small>
              <b>{best ? show(best.valueDiv) : "-"}</b>
              {best && (
                <span className="muted">
                  in {name(best.target)} {"\u00b7"} {pct(best.vsMarket)} vs market
                </span>
              )}
              {best?.suspect && <SuspectWarn />}
            </div>
            <VolumeCard v={v} item={item} qty={qty} verb="sell" />
          </div>

          <div className="cards direct">
            {plan.direct.map(({ target, sale, needs, thin }) => (
              <div className="card" key={target}>
                <small>Direct to {name(target).replace(/ Orb$/, "")}</small>
                {sale ? (
                  <>
                    <b>{sale.units.toLocaleString()} {name(target)}</b>
                    <span>{show(sale.valueDiv)}</span>
                    <span className={tone(sale.vsMarket)}>{pct(sale.vsMarket)} vs market</span>
                    <span className="muted">Gold {sale.gold === null ? "?" : sale.gold.toLocaleString()}</span>
                    {sale.left > 0 && <span className="muted">{sale.left.toLocaleString()} left over</span>}
                    {sale.suspect && <SuspectWarn />}
                    <PinButton draft={draft(sale)} />
                  </>
                ) : (
                  <span className="muted">{needs === null ? "No reliable direct market" : `Needs at least ${needs.toLocaleString()}`}</span>
                )}
                {thin && <span className="warn">Thin market</span>}
              </div>
            ))}
          </div>

          {!best ? (
            <p className="muted">
              {plan.minimum
                ? `${qty.toLocaleString()} is too few for a whole order. Smallest workable order: ${orderText(plan.minimum.route.path, plan.minimum.amounts, name)}`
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
                  <th className="r" title={GAIN_GOLD_TITLE}>Gold</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {plan.options.slice(0, 10).map((o) => (
                  <tr key={o.route.path.join(">")} className={o.suspect ? "suspect" : ""}>
                    <td className="small">
                      {orderText(o.route.path, o.amounts, name)}
                      {o.left > 0 && <div className="muted">{o.left.toLocaleString()} left over</div>}
                      {o.suspect && <SuspectWarn />}
                    </td>
                    <td className="r">
                      {o.units.toLocaleString()} {name(o.target)}
                    </td>
                    <td className="r">{show(o.valueDiv)}</td>
                    <td className={`r ${tone(o.vsMarket)}`}>{pct(o.vsMarket)}</td>
                    <td className="r">{o.vsDirect === null ? "-" : pct(o.vsDirect)}</td>
                    <td className="r">
                      <Gold v={v} cost={{ gold: o.gold, perGold: perTenThousandGold(o.valueDiv - o.spend * itemValue, o.gold) }} />
                    </td>
                    <td className="r"><PinButton draft={draft(o)} /></td>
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
