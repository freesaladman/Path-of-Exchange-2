// Loads a window of market data from the backend and runs every analysis on it.
import { useEffect, useMemo, useState } from "react";
import { findCycles, type Cycle } from "./analytics/arbitrage";
import { findFlips, type Flip } from "./analytics/flips";
import { orderGold, perTenThousandGold, type GoldCost } from "./analytics/gold";
import { marketFlip, planFlip, planLoop, type FlipPlan, type LoopPlan } from "./analytics/reach";
import { buildMarket, toPair, withoutOutliers, type ItemId, type Market } from "./analytics/market";
import { rankTrends, type Trend } from "./analytics/trends";
import { itemLiquidity, valueAll } from "./analytics/valuation";
import { api, type LeagueInfo } from "./api";
import { goldFee } from "./gold";
import { BASES } from "./names";
import { WINDOW_SECS, type ArbSettings, type FlipSettings, type UiSettings, type WindowKey } from "./settings";

export interface MarketView {
  /** League and window the data was loaded for. */
  scope: string;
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
  /** Every loop in the market, ranked by your profit (market-wide figure where you hold none of it). */
  cycles: (Cycle & { plan: LoopPlan & GoldCost })[];
  /** Every flip in the market, ranked the same way. */
  flips: (Flip & { plan: FlipPlan & GoldCost })[];
  trends: Trend[];
}

export const scopeOf = (league: string | undefined, window: WindowKey) => `${league}|${window}`;

export function windowRange(league: LeagueInfo, s: UiSettings): { from: number; to: number } | null {
  if (league.lastTs == null) return null;
  const to = league.lastTs + 3600;
  return { from: to - WINDOW_SECS[s.window], to };
}

type Raw = Awaited<ReturnType<typeof load>> & { scope: string };

export function useMarket(league: LeagueInfo | undefined, s: UiSettings, holdings: Record<string, number>) {
  const [raw, setRaw] = useState<Raw | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const range = league ? windowRange(league, s) : null;
  const name = league?.name;
  const from = range?.from;
  const to = range?.to;
  const scope = scopeOf(name, s.window);

  useEffect(() => {
    if (!name || from == null || to == null) return;
    let live = true;
    setLoading(true);
    load(name, from, to)
      .then((r) => {
        if (live) (setRaw({ ...r, scope }), setError(null));
      })
      .catch((e) => live && setError(String(e)))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [name, from, to, scope]);

  const heldKey = Object.entries(holdings)
    .sort()
    .map(([m, q]) => `${m}=${q}`)
    .join("|");
  // The heavy part (every loop and flip in the market) only reruns when new data lands or a threshold changes.
  const core = useMemo(() => (raw ? analyzeMarket(raw, s.arb, s.flip) : null), [raw, s.arb, s.flip]);
  // Holdings only re-plan the results already found.
  const view = useMemo(
    () => (core ? withHoldings(core, holdings) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [core, heldKey],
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

type Core = NonNullable<ReturnType<typeof analyzeMarket>>;

/** Hardcoded loop length: longer loops cost far more to search and rarely survive the fees. */
export const MAX_HOPS = 4;

function analyzeMarket(raw: Raw, arb: ArbSettings, flip: FlipSettings) {
  const metaById = new Map<ItemId, string>(Object.entries(raw.main.items).map(([id, m]) => [Number(id), m]));
  const idByMeta = new Map<string, ItemId>([...metaById].map(([id, m]) => [m, id]));
  const divine = idByMeta.get(BASES.divine);
  if (divine === undefined) return null;

  const full = buildMarket(raw.main.rows.map(toPair));
  const anchors = [idByMeta.get(BASES.exalted), idByMeta.get(BASES.chaos)].filter((x): x is ItemId => x !== undefined);
  const values = valueAll(full, divine, anchors);
  const liquidity = itemLiquidity(full, values);
  const market = withoutOutliers(full, values);
  const rateOf = (meta: string) => {
    const id = idByMeta.get(meta);
    return (id !== undefined && values.get(id)) || 1;
  };
  const hoursFor = (activity: number) => Math.max(1, Math.ceil(raw.hours * activity));
  const sideValues = (w: typeof raw.start) => (w ? valueAll(buildMarket(w.rows.map(toPair)), divine, anchors) : new Map<ItemId, number>());

  return {
    raw,
    metaById,
    idByMeta,
    market,
    values,
    liquidity,
    rates: { ex: rateOf(BASES.exalted), c: rateOf(BASES.chaos) },
    cycles: findCycles(market, values, {
      maxHops: MAX_HOPS,
      feePct: arb.feePct,
      minLiquidity: arb.minLiquidityDiv,
      minHours: hoursFor(arb.minActivity),
      minProfit: 0.002,
      limit: 20000,
      suspectPct: arb.suspectPct,
    }),
    flips: findFlips(market.pairs, values, {
      feePct: flip.feePct,
      minLiquidity: flip.minLiquidityDiv,
      minHours: hoursFor(flip.minActivity),
      minCrossings: flip.minCrossings,
      limit: 20000,
    }),
    startValues: sideValues(raw.start),
    endValues: sideValues(raw.end),
    feePct: arb.feePct,
    minPerGoldEx: { arb: arb.minPerGoldEx, flip: flip.minPerGoldEx },
  };
}

/** Adds what your stacks can do (or the market-wide figure where you hold nothing) and ranks by profit. */
function withHoldings(core: Core, holdings: Record<string, number>): MarketView {
  const { raw, metaById, idByMeta, market, values, liquidity } = core;
  const heldQty = new Map<ItemId, number>();
  for (const [m, q] of Object.entries(holdings)) {
    const id = idByMeta.get(m);
    if (id !== undefined && q > 0) heldQty.set(id, q);
  }
  const held = new Set(heldQty.keys());
  const onlyHeld = (m: Map<ItemId, number>) => new Map([...m].filter(([id]) => held.has(id)));
  const feeOf = (id: ItemId) => goldFee(metaById.get(id));
  // Gold is charged on the minimum order, so its profit is what gets compared.
  const goldCost = (path: ItemId[], amounts: number[]): GoldCost => {
    const gold = orderGold(path, amounts, feeOf);
    const profit = (amounts[amounts.length - 1] - amounts[0]) * (values.get(path[0]) ?? 0);
    return { gold, perGold: perTenThousandGold(profit, gold) };
  };
  const worthGold = ({ perGold }: GoldCost, minEx: number) => !(minEx > 0) || (perGold !== null && perGold >= minEx * core.rates.ex);

  return {
    scope: raw.scope,
    from: raw.from,
    to: raw.to,
    hours: raw.hours,
    market,
    held,
    metaOf: (id) => metaById.get(id),
    idOf: (m) => idByMeta.get(m),
    values,
    liquidity,
    rates: core.rates,
    cycles: core.cycles
      .flatMap((c) => {
        const plan = planLoop(c, heldQty, values, core.feePct) ?? planLoop(c, null, values, core.feePct);
        if (!plan) return [];
        const cost = goldCost(plan.path, plan.amounts);
        return worthGold(cost, core.minPerGoldEx.arb) ? [{ ...c, plan: { ...plan, ...cost } }] : [];
      })
      .sort((a, b) => b.plan.gainDiv - a.plan.gainDiv),
    flips: core.flips
      .flatMap((f) => {
        const plan = planFlip(f, heldQty, values) ?? marketFlip(f, values);
        if (!plan) return [];
        const cost = goldCost([plan.side, plan.other, plan.side], [plan.spend, plan.buys, plan.end]);
        return worthGold(cost, core.minPerGoldEx.flip) ? [{ ...f, plan: { ...plan, ...cost } }] : [];
      })
      .sort((a, b) => b.plan.gainDiv - a.plan.gainDiv),
    trends: rankTrends(core.startValues, onlyHeld(core.endValues), liquidity, 0),
  };
}
