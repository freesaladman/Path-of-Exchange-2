import type { BaseKey } from "./names";

export type WindowKey = "1h" | "6h" | "24h" | "7d" | "30d" | "league";

export const WINDOW_SECS: Record<Exclude<WindowKey, "league">, number> = {
  "1h": 3600,
  "6h": 6 * 3600,
  "24h": 86_400,
  "7d": 7 * 86_400,
  "30d": 30 * 86_400,
};

export interface UiSettings {
  league: string | null;
  window: WindowKey;
  base: BaseKey;
  /** % lost per trade hop (gold fee, slippage). */
  feePct: number;
  maxHops: number;
  /** Per-hop minimum volume over the window, in divines. */
  minLiquidityDiv: number;
  /** Minimum share of window hours a pair must have traded (0-1). */
  minActivity: number;
  alertArbPct: number;
  alertFlipPct: number;
  alertMinLiquidityDiv: number;
}

export const DEFAULTS: UiSettings = {
  league: null,
  window: "24h",
  base: "divine",
  feePct: 0.5,
  maxHops: 4,
  minLiquidityDiv: 20,
  minActivity: 0.5,
  alertArbPct: 3,
  alertFlipPct: 10,
  alertMinLiquidityDiv: 100,
};

export function parseSettings(raw: string | undefined): UiSettings {
  if (!raw) return DEFAULTS;
  try {
    return { ...DEFAULTS, ...(JSON.parse(raw) as Partial<UiSettings>) };
  } catch {
    return DEFAULTS;
  }
}
