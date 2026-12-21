import { useEffect, useMemo, useState } from "react";
import type { ItemId } from "../analytics/market";
import { bestRoute, valueHoldings } from "../analytics/portfolio";
import { api } from "../api";
import { num, pct } from "../format";
import { lookupNames, parseItemText } from "../itemText";
import { allItems, BASES, metasByName, nameOf, type BaseKey } from "../names";
import { valueSeries, type Point } from "../series";
import type { UiSettings } from "../settings";
import type { MarketView } from "../useMarket";
import { ValueChart } from "./Trends";

interface Props {
  v: MarketView;
  league: string;
  unit: string;
  settings: UiSettings;
  holdings: Record<string, number>;
  onHoldings: (h: Record<string, number>) => void;
}

export function Portfolio({ v, league, unit, settings, holdings, onHoldings }: Props) {
  const [pick, setPick] = useState("");
  const [qty, setQty] = useState("");
  const [target, setTarget] = useState<BaseKey>(settings.base);
  const [history, setHistory] = useState<Point[] | null>(null);
  const items = useMemo(allItems, []);
  const byName = useMemo(() => new Map(items.map((i) => [i.name.toLowerCase(), i.meta])), [items]);

  const valued = valueHoldings(holdings, v.idOf, v.values);
  const targetId = v.idOf(BASES[target]);

  const save = async (meta: string, n: number) => {
    await api.setHolding(meta, n);
    const next = { ...holdings };
    if (n > 0) next[meta] = n;
    else delete next[meta];
    onHoldings(next);
  };

  // Ctrl+C a stack in game, Ctrl+V here: sets (replaces) that item's quantity.
  const [pasteMsg, setPasteMsg] = useState<string | null>(null);
  useEffect(() => {
    const onPaste = async (e: ClipboardEvent) => {
      const stacks = parseItemText(e.clipboardData?.getData("text/plain") ?? "");
      if (!stacks.length) return; // Not item text: let normal paste happen.
      e.preventDefault();
      const next = { ...holdings };
      const done: string[] = [];
      const unknown: string[] = [];
      for (const stack of stacks) {
        const { qty } = stack;
        const name = lookupNames(stack).find((n) => metasByName(n).length) ?? stack.name;
        const metas = metasByName(name);
        // Prefer the id that actually trades, if a name maps to several.
        const meta = metas.find((m) => v.idOf(m) !== undefined) ?? metas[0];
        if (!meta) {
          unknown.push(lookupNames(stack)[0]);
          continue;
        }
        await api.setHolding(meta, qty);
        next[meta] = qty;
        done.push(`${name} = ${qty.toLocaleString()}`);
      }
      onHoldings(next);
      setPasteMsg([done.length && `Set ${done.join(", ")}`, unknown.length && `Unknown item: ${unknown.join(", ")}`].filter(Boolean).join(" · "));
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [holdings, onHoldings, v]);

  const add = async () => {
    const meta = byName.get(pick.trim().toLowerCase());
    const n = Number(qty);
    if (!meta || !(n >= 0)) return;
    await save(meta, n);
    setPick("");
    setQty("");
  };

  // Total value over the window, from each holding's value series.
  const holdingIds = valued.rows.map((r) => r.item).filter((x): x is ItemId => x !== undefined);
  const idsKey = holdingIds.join() + "|" + Object.values(holdings).join();
  useEffect(() => {
    const divine = v.idOf(BASES.divine);
    if (!holdingIds.length || divine === undefined || v.hours < 2) return setHistory(null);
    let live = true;
    const bridges = [v.idOf(BASES.exalted), v.idOf(BASES.chaos)].filter((x): x is ItemId => x !== undefined);
    valueSeries(league, v.from, v.to, holdingIds, divine, bridges).then((series) => {
      if (!live) return;
      const totals = new Map<number, number>();
      for (const r of valued.rows) {
        if (r.item === undefined) continue;
        for (const p of series.get(r.item) ?? []) totals.set(p.t, (totals.get(p.t) ?? 0) + p.v * r.qty);
      }
      setHistory([...totals].sort((a, b) => a[0] - b[0]).map(([t, val]) => ({ t, v: val })));
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idsKey, league, v.from, v.to]);

  return (
    <section>
      <p className="muted">
        PoE2 has no stash API, so enter what you hold. Values use the current window's prices. "Best route" is the most {nameOf(BASES[target])} you'd get
        per unit within {settings.maxHops} hops after fees, compared to the direct pair.
      </p>
      <p className="paste-hint">
        <b>Quick add:</b> hover a stack in game, press Ctrl+C, then Ctrl+V anywhere here. It replaces that item's quantity.
        {pasteMsg && <span className="good"> {pasteMsg}</span>}
      </p>
      <div className="row">
        <input list="all-items" placeholder="Item (e.g. Exalted Orb)" value={pick} onChange={(e) => setPick(e.target.value)} />
        <input type="number" min={0} placeholder="Qty" value={qty} onChange={(e) => setQty(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} />
        <button onClick={add}>Add / set</button>
        <datalist id="all-items">
          {items.map((i) => (
            <option key={i.meta} value={i.name} />
          ))}
        </datalist>
        <span className="spacer" />
        <label>
          Convert into{" "}
          <select value={target} onChange={(e) => setTarget(e.target.value as BaseKey)}>
            <option value="divine">Divine Orb</option>
            <option value="exalted">Exalted Orb</option>
            <option value="chaos">Chaos Orb</option>
          </select>
        </label>
      </div>

      <h2 className="total">
        Total: {num(valued.total / v.baseInDiv)} {unit}
      </h2>
      {history && history.length > 1 && <ValueChart points={history} unit={unit} baseInDiv={v.baseInDiv} />}

      <table>
        <thead>
          <tr>
            <th>Item</th>
            <th className="r">Qty</th>
            <th className="r">Each</th>
            <th className="r">Total</th>
            <th>Best route into {nameOf(BASES[target])}</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {valued.rows.map((r) => {
            const route =
              r.item !== undefined && targetId !== undefined
                ? bestRoute(v.market, v.values, r.item, targetId, { maxHops: settings.maxHops, feePct: settings.feePct, minLiquidity: settings.minLiquidityDiv })
                : null;
            const direct = route && r.item !== undefined && targetId !== undefined ? bestRoute(v.market, v.values, r.item, targetId, { maxHops: 1, feePct: settings.feePct, minLiquidity: 0 }) : null;
            return (
              <tr key={r.meta}>
                <td>{nameOf(r.meta)}</td>
                <td className="r">
                  <input key={r.qty} className="qty" type="number" min={0} defaultValue={r.qty} onBlur={(e) => Number(e.target.value) !== r.qty && save(r.meta, Number(e.target.value))} />
                </td>
                <td className="r">{r.unit ? num(r.unit / v.baseInDiv) : <span className="muted">no trades</span>}</td>
                <td className="r">{num(r.total / v.baseInDiv)}</td>
                <td className="small">
                  {!route ? (
                    <span className="muted">-</span>
                  ) : route.edges.length === 0 ? (
                    <span className="muted">already there</span>
                  ) : (
                    <>
                      {route.path.map((id) => nameOf(v.metaOf(id))).join(" → ")}: {num(route.rate * r.qty)} total
                      {direct && route.edges.length > 1 && <span className="good"> ({pct(route.rate / direct.rate - 1)} vs direct)</span>}
                    </>
                  )}
                </td>
                <td>
                  <button className="link" onClick={() => save(r.meta, 0)}>
                    remove
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
