import { useMemo, useState } from "react";
import type { ItemId } from "../analytics/market";
import { planSourcing } from "../analytics/sourcing";
import { num, pct } from "../format";
import { Money } from "./Money";
import { BASES, nameOf } from "../names";
import type { SourceSettings } from "../settings";
import { SourceSettingsPanel } from "./Fields";
import type { MarketView } from "../useMarket";

interface Props {
  v: MarketView;
  settings: SourceSettings;
  onSettings: (p: Partial<SourceSettings>) => void;
  holdings: Record<string, number>;
}

export function Source({ v, settings, onSettings, holdings }: Props) {
  const [pick, setPick] = useState("");
  const [want, setWant] = useState("1");

  // Only items that actually traded in this window can be sourced.
  const tradeable = useMemo(
    () =>
      [...v.values.keys()]
        .map((id) => ({ id, name: nameOf(v.metaOf(id)) }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [v],
  );
  const byName = useMemo(() => new Map(tradeable.map((t) => [t.name.toLowerCase(), t.id])), [tradeable]);
  const target = byName.get(pick.trim().toLowerCase());
  const qty = Math.max(0, Number(want) || 0);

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
      alsoQuote,
    });
  }, [v, target, qty, holdings, settings.maxHops, settings.feePct, settings.minLiquidityDiv]);

  const show = (div: number) => <Money v={v} div={div} />;
  const name = (id: ItemId) => nameOf(v.metaOf(id));
  const targetValue = target !== undefined ? v.values.get(target) ?? 0 : 0;
  // Units of the target traded per hour across all its markets in the window.
  const perHour = target !== undefined ? (v.market.out.get(target) ?? []).reduce((s, e) => s + e.volFrom, 0) / v.hours : 0;
  // Only quote currencies you hold enough of to pay the full whole-unit price yourself.
  const quotable = plan?.options.filter((o) => o.held >= o.spendForWant) ?? [];
  const cheapestUnheld = plan?.options.find((o) => o.held === 0);

  return (
    <section>
      <SourceSettingsPanel s={settings} onChange={onSettings} />
      <p className="muted">
        Pick something sold on the currency exchange and how many you want. This finds the cheapest way to buy it with what you hold, including
        multi-step routes, after the per-hop fee. Only exchange items work (currency, omens, essences, uncut gems, soul cores…), not uniques or rares.
      </p>
      <div className="row">
        <input list="tradeable-items" placeholder="Item you want (e.g. Omen of Light)" value={pick} onChange={(e) => setPick(e.target.value)} />
        <input type="number" min={1} value={want} onChange={(e) => setWant(e.target.value)} title="How many you want" />
        <datalist id="tradeable-items">
          {tradeable.map((t) => (
            <option key={t.id} value={t.name} />
          ))}
        </datalist>
        {pick && target === undefined && <span className="muted small">No exchange market for that in this window.</span>}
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
                for {num(plan.covered)} of {num(qty)}
                {plan.covered > 0 && targetValue > 0 && ` · ${pct(plan.costDiv / (targetValue * plan.covered) - 1)} vs market`}
              </span>
            </div>
            <div className="card">
              <small>Traded per hour</small>
              <b>{num(perHour)}</b>
              <span className={qty > perHour * 0.25 ? "warn" : "muted"}>
                {qty > perHour * 0.25 ? "Big order for this market: buy over several hours" : "Plenty of volume"}
              </span>
            </div>
          </div>

          {plan.short > 0 && (
            <div className="banner-bad">
              <b>{plan.covered > 0 ? "You can't afford all of this." : "You can't afford this with what you hold."}</b> Your holdings cover {num(plan.covered)} of{" "}
              {num(qty)}, so you're short {num(plan.short)}
              {cheapestUnheld && (
                <>
                  {" "}
                  (about {show(plan.short * cheapestUnheld.costDiv)} more, cheapest via {name(cheapestUnheld.from)})
                </>
              )}
              .
            </div>
          )}

          <h3>Plan</h3>
          {plan.steps.length === 0 ? (
            <p className="muted">Nothing you hold can buy this. Add holdings on the Portfolio tab, or see the quotes below.</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Spend</th>
                  <th>Route</th>
                  <th className="r">Get</th>
                  <th className="r">Cost</th>
                </tr>
              </thead>
              <tbody>
                {plan.steps.map((s) => (
                  <tr key={s.option.from}>
                    <td>
                      {num(s.spend)} {name(s.option.from)}
                    </td>
                    <td className="small">{s.option.route.path.map(name).join(" → ")}</td>
                    <td className="r">{num(s.units)}</td>
                    <td className="r">{show(s.costDiv)}</td>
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
                <th className="r" title="Whole units of the paying currency that buy exactly the amount you asked for">Cost for {num(qty)}</th>
                <th className="r">Cost (value)</th>
                <th className="r" title="How much more than the item's market value you pay this way">vs market</th>
                <th className="r">You hold</th>
                <th className="r" title="How many your holding could buy">Can buy</th>
              </tr>
            </thead>
            <tbody>
              {quotable.map((o) => (
                <tr key={o.from}>
                  <td>{name(o.from)}</td>
                  <td className="small">{o.route.path.map(name).join(" → ")}</td>
                  <td className="r">{num(o.spendForWant)}</td>
                  <td className="r">
                    <Money v={v} div={o.costDivForWant} />
                  </td>
                  <td className={`r ${o.premium <= 0.02 ? "good" : o.premium > 0.15 ? "bad" : ""}`}>{pct(o.premium)}</td>
                  <td className="r muted">{o.held ? num(o.held) : "-"}</td>
                  <td className="r">{o.held ? num(o.affordable) : "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          )}
          <p className="muted small">
            Costs use the window's mean prices; check the live rate in game before placing orders. Routes skip markets thinner than your min volume setting.
          </p>
        </>
      )}
    </section>
  );
}
