import { useEffect, useMemo, useRef, useState } from "react";
import type { ItemId } from "../analytics/market";
import { MAX_ROUNDING_LOSS } from "../analytics/orders";
import { bestConversion, bestRoute, routeMinimum, valueHoldings } from "../analytics/portfolio";
import { api } from "../api";
import { orderText, pct } from "../format";
import { lookupNames, parseItemText } from "../itemText";
import { allItems, BASES, metasByName, nameOf, type BaseKey } from "../names";
import { valueSeries, type Point } from "../series";
import type { SourceSettings } from "../settings";
import type { MarketView } from "../useMarket";
import { Money } from "./Money";
import { ValueChart, type BaseSeries } from "./Trends";

interface Props {
  v: MarketView;
  league: string;
  /** Shares the Source tab's thresholds. */
  settings: SourceSettings;
  holdings: Record<string, number>;
  onHoldings: (h: Record<string, number>) => void;
}

export function Portfolio({ v, league, settings, holdings, onHoldings }: Props) {
  const [pick, setPick] = useState("");
  const [qty, setQty] = useState("");
  const [target, setTarget] = useState<BaseKey>("divine");
  const [history, setHistory] = useState<Point[] | null>(null);
  const [historyBases, setHistoryBases] = useState<BaseSeries>({});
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

  // Ctrl+C an item in game, Ctrl+V here. A stack replaces that item's quantity; a single
  // unstacked item (gems in the gem tab) adds one, so you can paste each gem in turn.
  const [pasteMsg, setPasteMsg] = useState<string | null>(null);
  const [undo, setUndo] = useState<Record<string, number> | null>(null);
  useEffect(() => {
    const onPaste = async (e: ClipboardEvent) => {
      const stacks = parseItemText(e.clipboardData?.getData("text/plain") ?? "");
      if (!stacks.length) return; // Not item text: let normal paste happen.
      e.preventDefault();
      const next = { ...holdings };
      const before: Record<string, number> = {};
      const done: string[] = [];
      const unknown: string[] = [];
      for (const stack of stacks) {
        const name = lookupNames(stack).find((n) => metasByName(n).length) ?? stack.name;
        const metas = metasByName(name);
        // Prefer the id that actually trades, if a name maps to several.
        const meta = metas.find((m) => v.idOf(m) !== undefined) ?? metas[0];
        if (!meta) {
          unknown.push(lookupNames(stack)[0]);
          continue;
        }
        if (!(meta in before)) before[meta] = next[meta] ?? 0;
        const qty = stack.stacked ? stack.qty : (next[meta] ?? 0) + 1;
        await api.setHolding(meta, qty);
        next[meta] = qty;
        done.push(stack.stacked ? `${name} = ${qty.toLocaleString()}` : `${name} +1 → ${qty.toLocaleString()}`);
      }
      onHoldings(next);
      setUndo(Object.keys(before).length ? before : null);
      setPasteMsg([done.length && `Set ${done.join(", ")}`, unknown.length && `Unknown item: ${unknown.join(", ")}`].filter(Boolean).join(" · "));
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [holdings, onHoldings, v]);

  const undoPaste = async () => {
    if (!undo) return;
    const next = { ...holdings };
    for (const [meta, qty] of Object.entries(undo)) {
      await api.setHolding(meta, qty);
      if (qty > 0) next[meta] = qty;
      else delete next[meta];
    }
    onHoldings(next);
    setUndo(null);
    setPasteMsg("Undid last paste.");
  };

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
    valueSeries(league, v.from, v.to, [...new Set([...holdingIds, ...bridges])], divine, bridges).then((series) => {
      if (!live) return;
      const [exId, chaosId] = [v.idOf(BASES.exalted), v.idOf(BASES.chaos)];
      setHistoryBases({ exalted: exId !== undefined ? series.get(exId) : undefined, chaos: chaosId !== undefined ? series.get(chaosId) : undefined });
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

  // Rows with their best conversion route, then search + sort.
  type SortKey = "name" | "qty" | "unit" | "total" | "gain";
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: "total", desc: true });
  const searchRef = useRef<HTMLInputElement>(null);

  const rows = useMemo(
    () =>
      valued.rows.map((r) => {
        const ok = r.item !== undefined && targetId !== undefined;
        const opts = { feePct: settings.feePct, minLiquidity: settings.minLiquidityDiv };
        const route = ok ? bestConversion(v.market, v.values, r.item!, targetId!, { ...opts, maxHops: settings.maxHops }, r.qty) : null;
        const direct = ok ? bestConversion(v.market, v.values, r.item!, targetId!, { ...opts, maxHops: 1, minLiquidity: 0 }, route?.spend ?? r.qty) : null;
        const gain = route && direct && route.route.edges.length > 1 && direct.spend === route.spend ? route.units / direct.units - 1 : 0;
        const path = route?.route ?? (ok ? bestRoute(v.market, v.values, r.item!, targetId!, { ...opts, maxHops: settings.maxHops }) : null);
        const minimum = path?.edges.length ? routeMinimum(path, opts.feePct) : null;
        const minText = minimum && path && minimum.spend !== route?.spend
          ? orderText(path.path, minimum.amounts, (id) => nameOf(v.metaOf(id))) : null;
        return { r, route, gain, minText };
      }),
    // valued is rebuilt each render; holdings + view identify it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [holdings, v, targetId, settings.feePct, settings.minLiquidityDiv, settings.maxHops],
  );

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const pick = (x: (typeof rows)[number]): string | number =>
      sort.key === "name" ? nameOf(x.r.meta).toLowerCase() : sort.key === "gain" ? x.gain : x.r[sort.key];
    return rows
      .filter((x) => !q || nameOf(x.r.meta).toLowerCase().includes(q))
      .sort((a, b) => {
        const [x, y] = [pick(a), pick(b)];
        const c = x < y ? -1 : x > y ? 1 : 0;
        return sort.desc ? -c : c;
      });
  }, [rows, query, sort]);

  // Typing anywhere (outside another field) goes to the search box; Esc clears it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const el = e.target as HTMLElement;
      if (el.closest("input, select, textarea")) return;
      if (e.key === "Escape") return setQuery("");
      if (e.key === "Backspace") return setQuery((q) => q.slice(0, -1));
      if (e.key.length !== 1) return;
      e.preventDefault();
      setQuery((q) => q + e.key);
      searchRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const SortTh = ({ k, label, right }: { k: SortKey; label: string; right?: boolean }) => (
    <th
      className={`sortable ${right ? "r" : ""}`}
      onClick={() => setSort((s) => (s.key === k ? { key: k, desc: !s.desc } : { key: k, desc: k !== "name" }))}
    >
      {label}
      {sort.key === k ? (sort.desc ? " ▾" : " ▴") : ""}
    </th>
  );

  return (
    <section>
      <p className="muted">
        PoE2 has no stash API, so enter what you hold. Values use the current window's prices. "Best route" is the most {nameOf(BASES[target])} you'd get
        within {settings.maxHops} hops after fees. Orders leave any excess in your stash and skip routes that lose more than {MAX_ROUNDING_LOSS * 100}% to rounding.
      </p>
      <p className="paste-hint">
        <b>Quick add:</b> hover an item in game, press Ctrl+C, then Ctrl+V anywhere here. A stack replaces that item's quantity; a single
        gem (gem tab) adds one, so paste each gem in turn.
        {pasteMsg && <span className="good"> {pasteMsg}</span>}
        {undo && (
          <button className="link" onClick={undoPaste}>
            undo
          </button>
        )}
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
        Total: <Money v={v} div={valued.total} />
      </h2>
      {history && history.length > 1 && <ValueChart points={history} bases={historyBases} />}

      <div className="row">
        <input
          ref={searchRef}
          className="search"
          placeholder="Type to search holdings… (Esc clears)"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setQuery("");
              e.currentTarget.blur();
            }
          }}
        />
        <span className="muted small">
          {shown.length} of {rows.length}
        </span>
      </div>
      <table>
        <thead>
          <tr>
            <SortTh k="name" label="Item" />
            <SortTh k="qty" label="Qty" right />
            <SortTh k="unit" label="Each" right />
            <SortTh k="total" label="Total" right />
            <SortTh k="gain" label={`Best route into ${nameOf(BASES[target])}`} />
            <th></th>
          </tr>
        </thead>
        <tbody>
          {shown.map(({ r, route, gain, minText }) => (
            <tr key={r.meta}>
              <td>{nameOf(r.meta)}</td>
              <td className="r">
                <input key={r.qty} className="qty" type="number" min={0} defaultValue={r.qty} onBlur={(e) => Number(e.target.value) !== r.qty && save(r.meta, Number(e.target.value))} />
              </td>
              <td className="r">{r.unit ? <Money v={v} div={r.unit} /> : <span className="muted">no trades</span>}</td>
              <td className="r">
                <Money v={v} div={r.total} />
              </td>
              <td className="small">
                {!route ? (
                  <span className="muted">{minText ? "Stack too small" : "-"}</span>
                ) : route.route.edges.length === 0 ? (
                  <span className="muted">already there</span>
                ) : (
                  <>
                    {orderText(route.route.path, route.amounts, (id) => nameOf(v.metaOf(id)))}
                    {gain > 0 && <span className="good"> ({pct(gain)} vs direct)</span>}
                  </>
                )}
                {minText && <div className="small muted">Minimum &middot; {minText}</div>}
              </td>
              <td>
                <button className="link" onClick={() => save(r.meta, 0)}>
                  remove
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
