import { useEffect, useMemo, useState } from "react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { ItemId } from "../analytics/market";
import { seriesStats } from "../analytics/trends";
import { num, pct, when } from "../format";
import { BASES, nameOf } from "../names";
import { valueSeries, type Point } from "../series";
import type { MarketView } from "../useMarket";

export function ValueChart({ points, unit, baseInDiv }: { points: Point[]; unit: string; baseInDiv: number }) {
  const data = points.map((p) => ({ t: p.t, v: p.v / baseInDiv }));
  return (
    <ResponsiveContainer width="100%" height={260}>
      <LineChart data={data} margin={{ top: 8, right: 16, bottom: 0, left: 8 }}>
        <CartesianGrid stroke="#2a2833" vertical={false} />
        <XAxis dataKey="t" type="number" domain={["dataMin", "dataMax"]} tickFormatter={(t) => when(t)} stroke="#8a8697" fontSize={11} minTickGap={60} />
        <YAxis stroke="#8a8697" fontSize={11} width={60} tickFormatter={(x) => num(x)} domain={["auto", "auto"]} />
        <Tooltip
          contentStyle={{ background: "#1c1a23", border: "1px solid #3a3645" }}
          labelFormatter={(t) => when(Number(t))}
          formatter={(x) => [`${num(Number(x))} ${unit}`, "value"]}
        />
        <Line type="monotone" dataKey="v" stroke="#d4a84c" dot={false} strokeWidth={2} isAnimationActive={false} />
      </LineChart>
    </ResponsiveContainer>
  );
}

export function Trends({ v, league, unit }: { v: MarketView; league: string; unit: string }) {
  const [selected, setSelected] = useState<ItemId | null>(null);
  const [points, setPoints] = useState<Point[] | null>(null);
  const [filter, setFilter] = useState("");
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
    valueSeries(league, v.from, v.to, [current], divine, bridges).then((m) => live && setPoints(m.get(current) ?? []));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current, league, v.from, v.to]);

  const stats = points ? seriesStats(points) : null;
  if (!v.held.size) return <p className="muted">Trends are limited to what you hold. Add holdings on the Portfolio tab first.</p>;
  if (v.hours < 2) return <p className="muted">Pick a window longer than an hour to see trends.</p>;

  return (
    <section className="split">
      <div className="list">
        <input placeholder="Filter items…" value={filter} onChange={(e) => setFilter(e.target.value)} />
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
                <td className="r">{num(t.end / v.baseInDiv)}</td>
                <td className={`r ${t.change >= 0 ? "good" : "bad"}`}>{pct(t.change)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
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
        {points ? <ValueChart points={points} unit={unit} baseInDiv={v.baseInDiv} /> : <p className="muted">Loading…</p>}
        <p className="muted small">Your holdings, biggest movers first. Change compares the first and last eighth of the window.</p>
      </div>
    </section>
  );
}
