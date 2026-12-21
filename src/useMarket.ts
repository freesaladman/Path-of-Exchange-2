// Loads a window of market data from the backend and runs every analysis on it.
import { useEffect, useMemo, useState } from "react";
import { findCycles, type Cycle } from "./analytics/arbitrage";
import { findFlips, type Flip } from "./analytics/flips";
import { planFlip, planLoop, type FlipPlan, type LoopPlan } from "./analytics/reach";
import { buildMarket, toPair, withoutOutliers, type ItemId, type Market } from "./analytics/market";
import { rankTrends, type Trend } from "./analytics/trends";
import { itemLiquidity, valueAll } from "./analytics/valuation";
import { api, type LeagueInfo } from "./api";
import { BASES } from "./names";
import { WINDOW_SECS, type UiSettings } from "./settings";

export interface MarketView {
  from: number;
  to: number;
  hours: number;
  /** Market with outlier pairs removed; used for loops, flips and routes. */
  market: Market;
  /** Held item ids; loops, flips and trends are limited to these. */
  held: Set<ItemId>;
  metaOf: (id: ItemId) => string | undefined;
  idOf: (meta: string) => ItemId | undefined;
  /** Item values in divines. */
  values: Map<ItemId, number>;
  liquidity: Map<ItemId, number>;
  /** Divide a divine amount by this to show it in the selected base. */
  /** Exalted and Chaos in divines, for showing amounts in all three units. */
  rates: { ex: number; c: number };
  /** Loops you can start from your own stock, ranked by your profit. */
  cycles: (Cycle & { plan: LoopPlan })[];
  /** Flips your stack can make, ranked by your profit. */
  flips: (Flip & { plan: FlipPlan })[];
  trends: Trend[];
}

export function windowRange(league: LeagueInfo, s: UiSettings): { from: number; to: number } | null {
  if (league.lastTs == null) return null;
  const to = league.lastTs + 3600;
  const from = s.window === "league" ? (league.firstTs ?? to - 86_400) : to - WINDOW_SECS[s.window];
  return { from, to };
}

type Raw = Awaited<ReturnType<typeof load>>;

export function useMarket(league: LeagueInfo | undefined, s: UiSettings, holdings: Record<string, number>) {
  const [raw, setRaw] = useState<Raw | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const range = league ? windowRange(league, s) : null;
  const name = league?.name;
  const from = range?.from;
  const to = range?.to;

  useEffect(() => {
    if (!name || from == null || to == null) return;
    let live = true;
    setLoading(true);
    load(name, from, to)
      .then((r) => {
        if (live) (setRaw(r), setError(null));
      })
      .catch((e) => live && setError(String(e)))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [name, from, to]);

  const { feePct, maxHops, minLiquidityDiv, minActivity } = s;
  const heldKey = Object.entries(holdings)
    .sort()
    .map(([m, q]) => `${m}=${q}`)
    .join("|");
  const view = useMemo(
    () => (raw ? analyze(raw, { ...s, feePct, maxHops, minLiquidityDiv, minActivity }, holdings) : null),
    // Only the analysis knobs and what you hold matter here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [raw, feePct, maxHops, minLiquidityDiv, minActivity, heldKey],
  );

  return { view, error, loading };
}

async function load(league: string, from: number, to: number) {
  const hours = Math.max(1, Math.round((to - from) / 3600));
  // Trend slices: the first and last eighth of the window (at least an hour each).
  const slice = Math.max(3600, Math.floor((to - from) / 8 / 3600) * 3600);
  const [main, start, end] = await Promise.all([
    api.window(league, from, to),
    hours > 1 ? api.window(league, from, from + slice) : null,
    hours > 1 ? api.window(league, to - slice, to) : null,
  ]);
  return { from, to, hours, main, start, end };
}

function analyze(raw: Awaited<ReturnType<typeof load>>, s: UiSettings, holdings: Record<string, number>): MarketView | null {
  const metaById = new Map<ItemId, string>(Object.entries(raw.main.items).map(([id, m]) => [Number(id), m]));
  const idByMeta = new Map<string, ItemId>([...metaById].map(([id, m]) => [m, id]));
  const divine = idByMeta.get(BASES.divine);
  if (divine === undefined) return null;

  const full = buildMarket(raw.main.rows.map(toPair));
  const anchors = [idByMeta.get(BASES.exalted), idByMeta.get(BASES.chaos)].filter((x): x is ItemId => x !== undefined);
  const values = valueAll(full, divine, anchors);
  const liquidity = itemLiquidity(full, values);
  const market = withoutOutliers(full, values);
  const heldQty = new Map<ItemId, number>();
  for (const [m, q] of Object.entries(holdings)) {
    const id = idByMeta.get(m);
    if (id !== undefined && q > 0) heldQty.set(id, q);
  }
  const held = new Set(heldQty.keys());
  const rateOf = (meta: string) => {
    const id = idByMeta.get(meta);
    return (id !== undefined && values.get(id)) || 1;
  };
  const rates = { ex: rateOf(BASES.exalted), c: rateOf(BASES.chaos) };
  const minHours = Math.max(1, Math.ceil(raw.hours * s.minActivity));

  const sideValues = (w: typeof raw.start) => (w ? valueAll(buildMarket(w.rows.map(toPair)), divine, anchors) : new Map<ItemId, number>());
  const onlyHeld = (m: Map<ItemId, number>) => new Map([...m].filter(([id]) => held.has(id)));

  return {
    from: raw.from,
    to: raw.to,
    hours: raw.hours,
    market,
    held,
    metaOf: (id) => metaById.get(id),
    idOf: (m) => idByMeta.get(m),
    values,
    liquidity,
    rates,
    cycles: findCycles(market, values, {
      maxHops: s.maxHops,
      feePct: s.feePct,
      minLiquidity: s.minLiquidityDiv,
      minHours,
      minProfit: 0.002,
      limit: 1000,
      touches: held,
    })
      .map((c) => ({ ...c, plan: planLoop(c, heldQty, values, s.feePct)! }))
      .filter((c) => c.plan)
      .sort((a, b) => b.plan.gainDiv - a.plan.gainDiv)
      .slice(0, 100),
    flips: findFlips(market.pairs.filter((p) => held.has(p.a) || held.has(p.b)), values, raw.hours, {
      feePct: s.feePct,
      minLiquidity: s.minLiquidityDiv,
      minHours,
      limit: 1000,
    })
      .map((f) => ({ ...f, plan: planFlip(f, heldQty, values)! }))
      .filter((f) => f.plan)
      .sort((a, b) => b.plan.gainDiv - a.plan.gainDiv)
      .slice(0, 100),
    trends: rankTrends(sideValues(raw.start), onlyHeld(sideValues(raw.end)), liquidity, 0),
  };
}
