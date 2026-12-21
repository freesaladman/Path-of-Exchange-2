// Value-over-time series for items, in divines.
import type { ItemId } from "./analytics/market";
import { api, type SeriesRow } from "./api";

export interface Point {
  t: number;
  v: number;
}

const order = (x: ItemId, y: ItemId): [ItemId, ItemId] => (x < y ? [x, y] : [y, x]);

/** ~60 points across the window, never finer than an hour. */
export const bucketFor = (from: number, to: number) => Math.max(3600, Math.round((to - from) / 60 / 3600) * 3600);

/**
 * Value of each item in divines per bucket. Uses the item's direct Divine pair when it
 * traded that bucket, otherwise bridges through Exalted or Chaos (whichever traded more).
 */
export async function valueSeries(
  league: string,
  from: number,
  to: number,
  items: ItemId[],
  divine: ItemId,
  bridges: ItemId[],
): Promise<Map<ItemId, Point[]>> {
  const bucket = bucketFor(from, to);
  const pairs = new Map<string, [ItemId, ItemId]>();
  const want = (x: ItemId, y: ItemId) => {
    if (x === y) return;
    const p = order(x, y);
    pairs.set(p.join(), p);
  };
  for (const b of bridges) want(b, divine);
  for (const it of items) {
    want(it, divine);
    for (const b of bridges) want(it, b);
  }
  const rows = await api.series(league, from, to, bucket, [...pairs.values()]);

  // rate[bucket][from>to] = "to per from"
  const rate = new Map<number, Map<string, { r: number; vol: number }>>();
  for (const [t, a, b, volA, , , , vwap] of rows as SeriesRow[]) {
    let m = rate.get(t);
    if (!m) rate.set(t, (m = new Map()));
    m.set(`${a}>${b}`, { r: vwap, vol: volA });
    m.set(`${b}>${a}`, { r: 1 / vwap, vol: volA });
  }

  const out = new Map<ItemId, Point[]>();
  const buckets = [...rate.keys()].sort((x, y) => x - y);
  for (const it of items) {
    const pts: Point[] = [];
    for (const t of buckets) {
      if (it === divine) {
        pts.push({ t, v: 1 });
        continue;
      }
      const m = rate.get(t)!;
      const direct = m.get(`${it}>${divine}`);
      if (direct) {
        pts.push({ t, v: direct.r });
        continue;
      }
      let best: { v: number; vol: number } | null = null;
      for (const b of bridges) {
        const leg = it === b ? { r: 1, vol: Infinity } : m.get(`${it}>${b}`);
        const bridge = m.get(`${b}>${divine}`);
        if (leg && bridge && (!best || leg.vol > best.vol)) best = { v: leg.r * bridge.r, vol: leg.vol };
      }
      if (best) pts.push({ t, v: best.v });
    }
    out.set(it, pts);
  }
  return out;
}
