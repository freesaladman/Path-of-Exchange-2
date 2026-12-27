// A pin is a frozen copy of one trade as it looked when pinned, so it can be compared with today's prices.
import { amountsFor, requiredSpend } from "./orders";

export type PinKind = "loop" | "flip" | "buy" | "sell";

/** What a view hands over when a row is pinned. */
export interface PinDraft {
  kind: PinKind;
  /** Items at each stop, as metadata paths (numeric ids are only stable within one database). */
  path: string[];
  /** The whole order at pin time, one amount per stop. */
  amounts: number[];
  /** Price on each hop before slippage, "received per given". Flips carry their buy and sell limits. */
  rates: number[];
  gold: number | null;
}

export interface Pin extends PinDraft {
  id: string;
  /** Milliseconds since the epoch. */
  pinnedAt: number;
  league: string;
  window: string;
  /** End of the data the pin was made from, in seconds. */
  dataTo: number;
  /** Slippage % per hop used for the pinned amounts, and again when repricing. */
  feePct: number;
}

/** The same trade at today's prices. */
export interface Repriced {
  /** Today's price on each hop. */
  rates: number[];
  /**
   * Loop and sell: what the same starting stack ends with. Buy: what the same quantity costs.
   * Flip: what you'd get back selling now, if the buy filled at your limit.
   */
  amount: number;
}

const last = <T>(xs: T[]) => xs[xs.length - 1];

/** `rateNow` returns the current price of a hop, or undefined if it has none. Null if any hop is missing. */
export function reprice(pin: Pin, rateNow: (from: string, to: string) => number | undefined): Repriced | null {
  const rates: number[] = [];
  for (let i = 0; i + 1 < pin.path.length; i++) {
    const rate = rateNow(pin.path[i], pin.path[i + 1]);
    if (!rate) return null;
    rates.push(rate);
  }
  const keep = 1 - pin.feePct / 100;
  const paid = rates.map((r) => r * keep);
  const amount =
    pin.kind === "buy" ? requiredSpend(paid, last(pin.amounts))
    : pin.kind === "flip" ? last(amountsFor([paid[1]], pin.amounts[1]))
    : last(amountsFor(paid, pin.amounts[0]));
  return { rates, amount };
}

/** How much better (positive) or worse today's figure is than the pinned one, as a fraction of the pinned one. */
export function change(pin: Pin, now: Repriced): number {
  // A buy compares costs, where less is better.
  if (pin.kind === "buy") return pin.amounts[0] / now.amount - 1;
  return now.amount / last(pin.amounts) - 1;
}

export function parsePins(raw: string | undefined): Pin[] {
  if (!raw) return [];
  try {
    const list: unknown = JSON.parse(raw);
    return Array.isArray(list) ? list.filter((p: Pin) => Array.isArray(p?.path) && Array.isArray(p.amounts) && Array.isArray(p.rates)) : [];
  } catch {
    return [];
  }
}
