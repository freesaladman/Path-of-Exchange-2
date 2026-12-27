export type WindowKey = "1h" | "6h" | "24h" | "7d";

export const WINDOW_SECS: Record<WindowKey, number> = {
  "1h": 3600,
  "6h": 6 * 3600,
  "24h": 86_400,
  "7d": 7 * 86_400,
};
export const WINDOWS = Object.keys(WINDOW_SECS) as WindowKey[];

/** Knobs for the Source tab. */
export interface SourceSettings {
  /** % lost per trade hop (slippage). */
  feePct: number;
  maxHops: number;
  /** Per-hop minimum volume over the window, in divines. */
  minLiquidityDiv: number;
  /** Results more than this % over market are flagged as suspect; 0 = never. */
  suspectPct: number;
}

/** Loop length is fixed (see MAX_HOPS in useMarket). */
export interface ArbSettings extends Omit<SourceSettings, "maxHops"> {
  /** Minimum share of window hours a pair must have traded (0-1). */
  minActivity: number;
  /** Least profit per 10k gold of fees, in Exalted; 0 = no filter. */
  minPerGoldEx: number;
}

export interface FlipSettings {
  feePct: number;
  minLiquidityDiv: number;
  minActivity: number;
  /** Times the price must cross its median in the window. */
  minCrossings: number;
  minPerGoldEx: number;
}

export interface OverviewSettings {
  /** Hide opportunities that would earn you less than this many divines. */
  minProfitDiv: number;
}

export interface UiSettings {
  league: string | null;
  window: WindowKey;
  source: SourceSettings;
  arb: ArbSettings;
  flip: FlipSettings;
  overview: OverviewSettings;
  alertArbPct: number;
  alertFlipPct: number;
  alertMinLiquidityDiv: number;
  /** Add items copied in game without a paste. */
  watchClipboard: boolean;
}

export const DEFAULTS: UiSettings = {
  league: null,
  window: "24h",
  source: { feePct: 0.5, maxHops: 4, minLiquidityDiv: 20, suspectPct: 30 },
  arb: { feePct: 0.5, minLiquidityDiv: 20, minActivity: 0.5, minPerGoldEx: 0, suspectPct: 30 },
  flip: { feePct: 0.5, minLiquidityDiv: 20, minActivity: 0.25, minCrossings: 3, minPerGoldEx: 0 },
  overview: { minProfitDiv: 0.5 },
  alertArbPct: 3,
  alertFlipPct: 10,
  alertMinLiquidityDiv: 100,
  watchClipboard: false,
};

/** Loads saved settings, carrying the old shared thresholds (one set for every tab) into the per-tab groups. */
export function parseSettings(raw: string | undefined): UiSettings {
  if (!raw) return DEFAULTS;
  try {
    const p = JSON.parse(raw) as Partial<UiSettings> & { feePct?: number; maxHops?: number; minLiquidityDiv?: number; minActivity?: number };
    const old = {
      feePct: p.feePct ?? undefined,
      maxHops: p.maxHops ?? undefined,
      minLiquidityDiv: p.minLiquidityDiv ?? undefined,
      minActivity: p.minActivity ?? undefined,
    };
    const defined = <T extends object>(o: T) => Object.fromEntries(Object.entries(o).filter(([, x]) => x !== undefined)) as Partial<T>;
    return {
      ...DEFAULTS,
      league: p.league ?? null,
      // Also catches windows that no longer exist.
      window: WINDOWS.includes(p.window!) ? p.window! : DEFAULTS.window,
      alertArbPct: p.alertArbPct ?? DEFAULTS.alertArbPct,
      alertFlipPct: p.alertFlipPct ?? DEFAULTS.alertFlipPct,
      alertMinLiquidityDiv: p.alertMinLiquidityDiv ?? DEFAULTS.alertMinLiquidityDiv,
      watchClipboard: p.watchClipboard ?? DEFAULTS.watchClipboard,
      source: { ...DEFAULTS.source, ...defined({ feePct: old.feePct, maxHops: old.maxHops, minLiquidityDiv: old.minLiquidityDiv }), ...p.source },
      overview: { ...DEFAULTS.overview, ...p.overview },
      arb: { ...DEFAULTS.arb, ...defined(old), ...p.arb },
      // Flips keep their own looser default activity; the old shared one was tuned for loops.
      flip: { ...DEFAULTS.flip, ...defined({ feePct: old.feePct, minLiquidityDiv: old.minLiquidityDiv }), ...p.flip },
    };
  } catch {
    return DEFAULTS;
  }
}
