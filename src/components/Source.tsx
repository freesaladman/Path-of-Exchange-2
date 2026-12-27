import { useMemo, useState, type ReactNode } from "react";
import type { ItemId } from "../analytics/market";
import { orderGold, perTenThousandGold } from "../analytics/gold";
import { planSourcing, type SourceOption } from "../analytics/sourcing";
import { orderText, pct } from "../format";
import { goldFee } from "../gold";
import { GAIN_GOLD_TITLE, Gold, Money } from "./Money";
import { BASES, nameOf } from "../names";
import type { SourceSettings } from "../settings";
import { SourceSettingsPanel } from "./Fields";
import type { MarketView } from "../useMarket";
import { metasOf, PinButton } from "./PinButton";
import { Sell } from "./Sell";
import { SuspectWarn, useTradeable, VolumeCard } from "./tradeable";

interface Props {
  v: MarketView;
  settings: SourceSettings;
  onSettings: (p: Partial<SourceSettings>) => void;
  holdings: Record<string, number>;
}

export function Source(props: Props) {
  const [selling, setSelling] = useState(false);
  const toggle = (
    <div className="seg">
      <button className={selling ? "" : "on"} onClick={() => setSelling(false)}>Buy</button>
      <button className={selling ? "on" : ""} onClick={() => setSelling(true)}>Sell</button>
    </div>
  );
  return selling ? <Sell {...props} toggle={toggle} /> : <Buy {...props} toggle={toggle} />;
}

function Buy({ v, settings, onSettings, holdings, toggle }: Props & { toggle: ReactNode }) {
  const [pick, setPick] = useState("");
  const [want, setWant] = useState("1");

  const { list, byName } = useTradeable(v);
  const target = byName.get(pick.trim().toLowerCase());
  const qty = Number.isSafeInteger(Number(want)) && Number(want) > 0 ? Number(want) : 0;

  const plan = useMemo(() => {
    if (target === undefined || !qty) return null;
    const held = new Map<ItemId, number>();
    for (const [meta, n] of Object.entries(holdings)) {
      const id = v.idOf(meta);
      if (id !== undefined) held.set(id, n);
    }
    const alsoQuote = Object.values(BASES)
      .map((m) => v.idOf(m))
      .filter((x): x is ItemId => x !== undefined);
    return planSourcing(v.market, v.values, target, qty, held, {
      maxHops: settings.maxHops,
      feePct: settings.feePct,
      minLiquidity: settings.minLiquidityDiv,
      suspectPct: settings.suspectPct,
      alsoQuote,
    });
  }, [v, target, qty, holdings, settings.maxHops, settings.feePct, settings.minLiquidityDiv, settings.suspectPct]);

  const show = (div: number) => <Money v={v} div={div} />;
  const name = (id: ItemId) => nameOf(v.metaOf(id));
  const targetValue = target !== undefined ? v.values.get(target) ?? 0 : 0;
  const goldCost = (o: SourceOption) => {
    const gold = orderGold(o.route.path, o.amounts, (id) => goldFee(v.metaOf(id)));
    const gain = o.amounts[o.amounts.length - 1] * targetValue - o.costDivForWant;
    return { gold, perGold: perTenThousandGold(gain, gold) };
  };
  const draft = (o: SourceOption, amounts: number[]) => () => ({
    kind: "buy" as const, path: metasOf(v, o.route.path), amounts, rates: o.route.edges.map((e) => e.mid),
    gold: orderGold(o.route.path, amounts, (id) => goldFee(v.metaOf(id))),
  });
  // Only quote currencies you hold enough of to pay the full whole-unit price yourself.
  const quotable = plan?.options.filter((o) => o.held >= o.spendForWant) ?? [];


  return (
    <section>
      <div className="row">
        {toggle}
        <input list="tradeable-items" placeholder="Item you want (e.g. Omen of Light)" value={pick} onChange={(e) => setPick(e.target.value)} />
        <input type="number" min={1} value={want} onChange={(e) => setWant(e.target.value)} title="How many you want" />
        {!qty && <span className="warn">Enter a positive whole quantity.</span>}
        <datalist id="tradeable-items">
          {list.map((t) => (
            <option key={t.id} value={t.name} />
          ))}
        </datalist>
        {pick && target === undefined && <span className="muted small">No exchange market for that in this window.</span>}
        <SourceSettingsPanel s={settings} onChange={onSettings} />
      </div>

      {plan && target !== undefined && (
        <>
          <div className="cards">
            <div className="card">
              <small>Market value</small>
              <b>{show(targetValue)}</b>
              <span className="muted">
                each · total {show(targetValue * qty)}
              </span>
            </div>
            <div className="card">
              <small>Your best plan</small>
              <b>{plan.covered ? show(plan.costDiv) : "-"}</b>
              <span className="muted">
                for {plan.covered.toLocaleString()} of {qty.toLocaleString()}
                {plan.covered > 0 && targetValue > 0 && ` \u00b7 ${pct(plan.costDiv / (targetValue * plan.covered) - 1)} vs market`}
              </span>
              {plan.steps.some((s) => s.option.suspect) && <SuspectWarn />}
            </div>
            <VolumeCard v={v} item={target} qty={qty} verb="buy" />
          </div>

          {plan.short > 0 && (
            <div className="banner-bad">
              <b>Short by {plan.short.toLocaleString()}.</b> Your holdings cover {plan.covered.toLocaleString()} of {qty.toLocaleString()} within the rounding limit.
              {plan.minimum && <div>Minimum order on this route &middot; {orderText(plan.minimum.route.path, plan.minimum.amounts, name)}</div>}
            </div>
          )}

          <h3>Plan</h3>
          {plan.steps.length === 0 ? (
            <p className="muted">No whole order fits your holdings and the rounding limit.</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Spend</th>
                  <th>Route</th>
                  <th className="r">Get</th>
                  <th className="r">Cost</th>
                  <th className="r" title={GAIN_GOLD_TITLE}>Gold</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {plan.steps.map((s) => (
                  <tr key={s.option.from} className={s.option.suspect ? "suspect" : ""}>
                    <td>
                      {s.spend.toLocaleString()} {name(s.option.from)}
                    </td>
                    <td className="small">
                      {orderText(s.option.route.path, s.option.amounts, name)}
                      {s.option.suspect && <SuspectWarn />}
                    </td>
                    <td className="r">{s.units.toLocaleString()}</td>
                    <td className="r">{show(s.costDiv)}</td>
                    <td className="r"><Gold v={v} cost={goldCost(s.option)} /></td>
                    <td className="r"><PinButton draft={draft(s.option, s.option.amounts)} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          <h3>All quotes</h3>
          {quotable.length === 0 ? (
            <p className="muted">No single currency you hold covers the full amount. See the plan above for what you can do with a mix.</p>
          ) : (
          <table>
            <thead>
              <tr>
                <th>Pay with</th>
                <th>Route</th>
                <th className="r" title="Whole units of the paying currency that buy exactly the amount you asked for">Cost for {qty.toLocaleString()}</th>
                <th className="r">Cost (value)</th>
                <th className="r" title="How much more than the item's market value you pay this way">vs market</th>
                <th className="r" title={GAIN_GOLD_TITLE}>Gold</th>
                <th className="r">You hold</th>
                <th className="r" title="How many your holding could buy">Can buy</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {quotable.map((o) => (
                <tr key={o.from} className={o.suspect ? "suspect" : ""}>
                  <td>{name(o.from)}</td>
                  <td className="small">
                    {o.route.path.map(name).join(" → ")}
                    {o.suspect && <SuspectWarn />}
                  </td>
                  <td className="r">{o.spendForWant.toLocaleString()}</td>
                  <td className="r">
                    <Money v={v} div={o.costDivForWant} />
                  </td>
                  <td className={`r ${o.premium <= 0.02 ? "good" : o.premium > 0.15 ? "bad" : ""}`}>{pct(o.premium)}</td>
                  <td className="r"><Gold v={v} cost={goldCost(o)} /></td>
                  <td className="r muted">{o.held ? o.held.toLocaleString() : "-"}</td>
                  <td className="r">{o.held ? o.affordable.toLocaleString() : "-"}</td>
                  <td className="r"><PinButton draft={draft(o, o.amounts)} /></td>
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
