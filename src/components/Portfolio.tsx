import { useEffect, useMemo, useRef, useState } from "react";
import type { ItemId } from "../analytics/market";
import { valueHoldings } from "../analytics/portfolio";
import type { holdingEdits } from "../holdingEdits";
import { lookupNames, parseItemText } from "../itemText";
import { allItems, BASES, metasByName, nameOf } from "../names";
import { valueSeries, type Point } from "../series";
import type { MarketView } from "../useMarket";
import { Money } from "./Money";
import { ValueChart, type BaseSeries } from "./Trends";

interface Props {
  v: MarketView;
  league: string;
  holdings: Record<string, number>;
  editHoldings: ReturnType<typeof holdingEdits>;
}

export function Portfolio({ v, league, holdings, editHoldings }: Props) {
  const [pick, setPick] = useState("");
  const [qty, setQty] = useState("");
  const [history, setHistory] = useState<Point[] | null>(null);
  const [historyBases, setHistoryBases] = useState<BaseSeries>({});
  const items = useMemo(allItems, []);
  const byName = useMemo(() => new Map(items.map((i) => [i.name.toLowerCase(), i.meta])), [items]);

  const valued = valueHoldings(holdings, v.idOf, v.values);

  const itemRef = useRef<HTMLInputElement>(null);
  const temporaryTarget = useRef(false);
  const [lastPaste, setLastPaste] = useState("");
  const [pasteError, setPasteError] = useState("");
  const [undo, setUndo] = useState<Record<string, number> | null>(null);
  const reportError = (error: unknown) => {
    setUndo(null);
    setPasteError(`Couldn't save all changes: ${String(error)}`);
  };
  const save = (meta: string, n: number) => editHoldings((_, set) => set(meta, n)).then(
    () => true,
    (error) => { reportError(error); return false; },
  );

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const stacks = parseItemText(e.clipboardData?.getData("text/plain") ?? "");
      if (!stacks.length) {
        if (temporaryTarget.current || !(e.target instanceof Element && e.target.closest("input, textarea, [contenteditable]"))) {
          if (temporaryTarget.current) e.preventDefault();
          setPasteError("No English PoE2 item text found. Copy the item again in game.");
        }
        return; // Preserve ordinary text paste.
      }
      e.preventDefault();
      void editHoldings(async (next, set) => {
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
          await set(meta, qty);
          done.push(`${(stack.stacked ? stack.qty : 1).toLocaleString()} ${name}`);
        }
        setUndo(Object.keys(before).length ? before : null);
        setLastPaste(done.join(", "));
        setPasteError(unknown.length ? `Unknown item: ${unknown.join(", ")}` : "");
      }).catch(reportError);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [editHoldings, v]);

  const undoPaste = () => {
    if (!undo) return;
    setUndo(null);
    void editHoldings(async (_, set) => {
      for (const [meta, qty] of Object.entries(undo)) await set(meta, qty);
      setLastPaste("");
      setPasteError("");
    }).catch(reportError);
  };

  const add = async () => {
    const meta = byName.get(pick.trim().toLowerCase());
    const n = Number(qty);
    if (!meta || !(n >= 0)) return;
    if (!(await save(meta, n))) return;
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

  type SortKey = "name" | "qty" | "unit" | "total";
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: "total", desc: true });
  const searchRef = useRef<HTMLInputElement>(null);

  const q = query.trim().toLowerCase();
  const sortValue = (r: (typeof valued.rows)[number]) => (sort.key === "name" ? nameOf(r.meta).toLowerCase() : r[sort.key]);
  const shown = valued.rows
    .filter((r) => !q || nameOf(r.meta).toLowerCase().includes(q))
    .sort((a, b) => {
      const [x, y] = [sortValue(a), sortValue(b)];
      const c = x < y ? -1 : x > y ? 1 : 0;
      return sort.desc ? -c : c;
    });

  // Typing anywhere (outside another field) goes to the search box; Esc clears it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Give WebKit an editable target for native Command+V. Only the paste
      // event imports items, so one shortcut can never import twice.
      if (e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "v" &&
          !e.defaultPrevented && !(e.target instanceof Element && e.target.closest("input, textarea, [contenteditable]"))) {
        const previous = document.activeElement;
        const field = itemRef.current;
        if (!field) return;
        temporaryTarget.current = true;
        field.focus({ preventScroll: true });
        window.setTimeout(() => {
          temporaryTarget.current = false;
          if (document.activeElement !== field) return;
          field.blur();
          if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
        }, 0);
      }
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
      <p className="paste-hint">
        <b>Quick Add:</b> {lastPaste}
        {pasteError && <span className="bad"> {pasteError}</span>}
        {undo && (
          <button className="link" onClick={undoPaste}>
            undo
          </button>
        )}
      </p>
      <div className="row">
        <input ref={itemRef} list="all-items" placeholder="Item (e.g. Exalted Orb)" value={pick} onChange={(e) => setPick(e.target.value)} />
        <input type="number" min={0} placeholder="Qty" value={qty} onChange={(e) => setQty(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} />
        <button onClick={add}>Add / set</button>
        <datalist id="all-items">
          {items.map((i) => (
            <option key={i.meta} value={i.name} />
          ))}
        </datalist>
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
          {shown.length} of {valued.rows.length}
        </span>
      </div>
      <table>
        <thead>
          <tr>
            <SortTh k="name" label="Item" />
            <SortTh k="qty" label="Qty" right />
            <SortTh k="unit" label="Unit value" right />
            <SortTh k="total" label="Total value" right />
            <th></th>
          </tr>
        </thead>
        <tbody>
          {shown.map((r) => (
            <tr key={r.meta}>
              <td>{nameOf(r.meta)}</td>
              <td className="r">
                <input key={r.qty} className="qty" type="number" min={0} defaultValue={r.qty} onBlur={(e) => Number(e.target.value) !== r.qty && save(r.meta, Number(e.target.value))} />
              </td>
              <td className="r">{r.unit ? <Money v={v} div={r.unit} /> : <span className="muted">no trades</span>}</td>
              <td className="r">
                <Money v={v} div={r.total} />
              </td>
              <td>
                <button className="link" aria-label={`Remove ${nameOf(r.meta)}`} onClick={() => save(r.meta, 0)}>
                  ×
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
