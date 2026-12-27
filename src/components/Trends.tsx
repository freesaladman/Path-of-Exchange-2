import { useEffect, useMemo, useState } from "react";
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { ItemId } from "../analytics/market";
import { seriesStats } from "../analytics/trends";
import { num, pct, when } from "../format";
import { BASES, nameOf } from "../names";
import { valueSeries, type Point } from "../series";
import { Money } from "./Money";
import type { MarketView } from "../useMarket";
import { useTypeToSearch } from "./table";

const LINES = [
  { key: "div", label: "Divine", color: "#6fcf8a" },
  { key: "ex", label: "Exalted", color: "#d4a84c" },
  { key: "c", label: "Chaos", color: "#5aa6e8" },
] as const;

/** Exalted and Chaos values (in divines) per bucket, to restate a divine series in each unit. */
export interface BaseSeries {
  exalted?: Point[];
  chaos?: Point[];
}

/**
 * Value over time in Divine, Exalted and Chaos at once. The three are on wildly different
 * scales, so each line is % change since the window start; the tooltip shows real values.
 */
export function ValueChart({ points, bases }: { points: Point[]; bases: BaseSeries }) {
  const ex = new Map((bases.exalted ?? []).map((p) => [p.t, p.v]));
  const ch = new Map((bases.chaos ?? []).map((p) => [p.t, p.v]));
  const rows = points.map((p) => ({
    t: p.t,
    div: p.v,
    ex: ex.get(p.t) ? p.v / ex.get(p.t)! : undefined,
    c: ch.get(p.t) ? p.v / ch.get(p.t)! : undefined,
  }));
  const first = Object.fromEntries(LINES.map((l) => [l.key, rows.find((r) => r[l.key] !== undefined)?.[l.key]]));
  const data = rows.map((r) => {
    const out: Record<string, number | undefined> = { t: r.t };
    for (const l of LINES) {
      const v = r[l.key];
      out[l.key] = v;
      out[`${l.key}Pct`] = v !== undefined && first[l.key] ? (v / first[l.key]! - 1) * 100 : undefined;
    }
    return out;
  });

  return (
    <ResponsiveContainer width="100%" height={260}>
      <LineChart data={data} margin={{ top: 8, right: 16, bottom: 0, left: 8 }}>
        <CartesianGrid stroke="#2a2833" vertical={false} />
        <XAxis dataKey="t" type="number" domain={["dataMin", "dataMax"]} tickFormatter={(t) => when(t)} stroke="#8a8697" fontSize={11} minTickGap={60} />
        <YAxis stroke="#8a8697" fontSize={11} width={50} tickFormatter={(x) => `${x > 0 ? "+" : ""}${Number(x).toFixed(0)}%`} domain={["auto", "auto"]} />
        <Tooltip
          contentStyle={{ background: "#1c1a23", border: "1px solid #3a3645" }}
          labelFormatter={(t) => when(Number(t))}
          formatter={(_x, _name, item) => {
            const key = String(item.dataKey).replace("Pct", "") as (typeof LINES)[number]["key"];
            const line = LINES.find((l) => l.key === key)!;
            const row = item.payload as Record<string, number>;
            return [`${num(row[key])} ${key} (${pct(row[`${key}Pct`] / 100)})`, line.label];
          }}
        />
        <Legend wrapperStyle={{ fontSize: 11 }} />
        {LINES.map((l) => (
          <Line key={l.key} name={l.label} type="monotone" dataKey={`${l.key}Pct`} stroke={l.color} dot={false} strokeWidth={2} isAnimationActive={false} connectNulls />
        ))}
      </LineChart>
    </ResponsiveContainer>
  );
}

const MIN_PANE = 280;
const GUTTER = 18; // handle plus the grid gaps around it
const WIDTH_KEY = "trendsListWidth";

/** List/graph split with a draggable handle. The saved width is clamped to whatever fits now. */
function useSplit() {
  const [box, setBox] = useState<HTMLElement | null>(null);
  const [total, setTotal] = useState(0);
  const [saved, setSaved] = useState(() => Number(localStorage.getItem(WIDTH_KEY)) || 380);
  useEffect(() => {
    if (!box) return;
    const observer = new ResizeObserver(() => setTotal(box.clientWidth));
    observer.observe(box);
    return () => observer.disconnect();
  }, [box]);
  const max = total ? Math.max(MIN_PANE, total - MIN_PANE - GUTTER) : Infinity;
  const clamp = (w: number) => Math.round(Math.min(max, Math.max(MIN_PANE, w)));
  const width = clamp(saved);
  const resize = (w: number) => {
    setSaved(clamp(w));
    localStorage.setItem(WIDTH_KEY, String(clamp(w)));
  };
  const handle = (
    <div
      className="split-handle"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize list"
      aria-valuenow={width}
      aria-valuemin={MIN_PANE}
      aria-valuemax={Number.isFinite(max) ? max : undefined}
      tabIndex={0}
      onPointerDown={(e) => {
        e.preventDefault(); // no text selection while dragging
        e.currentTarget.focus();
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && resize(e.clientX - box!.getBoundingClientRect().left - GUTTER / 2)}
      onKeyDown={(e) => {
        const step = e.key === "ArrowLeft" ? -20 : e.key === "ArrowRight" ? 20 : 0;
        if (!step) return;
        e.preventDefault();
        resize(width + step);
      }}
    />
  );
  return { ref: setBox, columns: `${width}px 6px minmax(0, 1fr)`, handle };
}

export function Trends({ v, league }: { v: MarketView; league: string }) {
  const [selected, setSelected] = useState<ItemId | null>(null);
  const [points, setPoints] = useState<Point[] | null>(null);
  const [bases, setBases] = useState<BaseSeries>({});
  const [filter, setFilter, filterRef] = useTypeToSearch();
  const split = useSplit();
  const divine = v.idOf(BASES.divine)!;
  const bridges = [v.idOf(BASES.exalted), v.idOf(BASES.chaos)].filter((x): x is ItemId => x !== undefined);

  const rows = useMemo(() => {
    const f = filter.toLowerCase();
    return v.trends.filter((t) => !f || nameOf(v.metaOf(t.item)).toLowerCase().includes(f)).slice(0, 150);
  }, [v, filter]);

  const current = selected ?? rows[0]?.item ?? null;
  useEffect(() => {
    if (current == null) return;
    let live = true;
    setPoints(null);
    const [exId, chaosId] = [v.idOf(BASES.exalted), v.idOf(BASES.chaos)];
    valueSeries(league, v.from, v.to, [current, ...bridges], divine, bridges).then((m) => {
      if (!live) return;
      setBases({ exalted: exId !== undefined ? m.get(exId) : undefined, chaos: chaosId !== undefined ? m.get(chaosId) : undefined });
      setPoints(m.get(current) ?? []);
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current, league, v.from, v.to]);

  const stats = points ? seriesStats(points) : null;
  if (!v.held.size) return <p className="muted">Trends are limited to what you hold. Add holdings on the Portfolio tab first.</p>;
  if (v.hours < 2) return <p className="muted">Pick a window longer than an hour to see trends.</p>;

  return (
    <section className="split" ref={split.ref} style={{ gridTemplateColumns: split.columns }}>
      <div className="list">
        <div className="list-head">
          <input
            ref={filterRef}
            placeholder="Filter items… (type anywhere, Esc clears)"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                setFilter("");
                e.currentTarget.blur();
              }
            }}
          />
        </div>
        <table>
          <thead>
            <tr>
              <th>Item</th>
              <th className="r">Now</th>
              <th className="r">Change</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((t) => (
              <tr key={t.item} className={t.item === current ? "sel" : ""} onClick={() => setSelected(t.item)}>
                <td>{nameOf(v.metaOf(t.item))}</td>
                <td className="r">
                  <Money v={v} div={t.end} />
                </td>
                <td className={`r ${t.change >= 0 ? "good" : "bad"}`}>{pct(t.change)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {split.handle}
      <div className="detail">
        {current != null && <h3>{nameOf(v.metaOf(current))}</h3>}
        {stats && (
          <div className="stats">
            <span>
              Change <b className={stats.change >= 0 ? "good" : "bad"}>{pct(stats.change)}</b>
            </span>
            <span>
              Trend <b>{pct(stats.slopePerDay)}/day</b>
            </span>
            <span>
              Volatility <b>{pct(stats.volatility)}</b> per step
            </span>
          </div>
        )}
        {points ? <ValueChart points={points} bases={bases} /> : <p className="muted">Loading…</p>}
      </div>
    </section>
  );
}
