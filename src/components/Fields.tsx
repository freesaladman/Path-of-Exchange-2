import { useEffect, useRef, useState } from "react";
import type { ArbSettings, FlipSettings, OverviewSettings, SourceSettings } from "../settings";

/** A "?" badge that shows a plain-English explanation on hover. */
export function Tip({ text }: { text: string }) {
  return (
    <span className="tip" tabIndex={0} data-tip={text}>
      ?
    </span>
  );
}

export function Num({ label, hint, tip, value, step, onChange }: { label: string; hint: string; tip: string; value: number; step?: number; onChange: (n: number) => void }) {
  return (
    <label className="field">
      <span>
        {label} <Tip text={tip} />
      </span>
      <input type="number" step={step ?? 1} value={value} onChange={(e) => e.target.value !== "" && onChange(Number(e.target.value))} />
      <small>{hint}</small>
    </label>
  );
}

const feeField = (value: number, onChange: (n: number) => void, what: string) => (
  <Num
    label="Slippage per hop (%)"
    tip={`Trades often fill at a slightly worse rate than the average. This knocks that % off each trade in ${what}. Example: at 0.5%, a 3-trade loop must make more than ~1.5% just to break even. Raise it to only see results that clear a bigger safety margin.`}
    hint="Haircut per trade for slippage"
    value={value}
    step={0.1}
    onChange={onChange}
  />
);

const volumeField = (value: number, onChange: (n: number) => void) => (
  <Num
    label="Min volume per hop (div)"
    tip="Ignores any market that traded less than this much (in divines) during the selected window. Thin markets show fake-looking deals because one odd trade sets the price, and you can't actually trade much in them. Raise it for safer, bigger markets; lower it to see more niche items."
    hint="Ignore pairs that traded less than this over the window"
    value={value}
    onChange={onChange}
  />
);

const suspectField = (value: number, onChange: (n: number) => void) => (
  <Num
    label="Suspect above (%)"
    tip="A result that beats market value by more than this is almost always a thin or mispriced market, so it's flagged and ranked behind the believable ones. 0 never flags."
    hint="0 = never flag"
    value={value}
    onChange={(n) => onChange(Math.max(0, n))}
  />
);

const activityField = (value: number, onChange: (n: number) => void) => (
  <Num
    label="Min activity (%)"
    tip="A market must have traded in at least this share of the window's hours to count. At 50% on a 24h window, a pair needs trades in 12+ different hours. Filters out markets that only woke up once, which is where most bogus prices come from. Lower it to see quieter markets."
    hint="Pairs must have traded in this share of the window's hours"
    value={Math.round(value * 100)}
    onChange={(p) => onChange(Math.min(100, Math.max(0, p)) / 100)}
  />
);

const hopsField = (value: number, onChange: (n: number) => void, what: string) => (
  <Num
    label="Max hops"
    tip={`The most trades in a row the app will chain together, e.g. Chaos → Exalted → Omen → Divine is 3 hops. More hops can find better ${what} but each one adds gold cost, slippage and risk that a price moves while you're mid-way. 3 or 4 is sensible.`}
    hint={`Longest ${what.replace(/s$/, "")} (3-5)`}
    value={value}
    onChange={(n) => onChange(Math.min(5, Math.max(3, n)))}
  />
);

const perGoldField = (value: number, onChange: (n: number) => void) => (
  <Num
    label="Min profit per 10k gold (ex)"
    tip="Every exchange trade costs gold. This hides results whose minimum order earns less than this many Exalted per 10k gold spent, and any with an unknown gold fee. 0 turns the filter off."
    hint="0 = no filter"
    value={value}
    step={0.1}
    onChange={(n) => onChange(Math.max(0, n))}
  />
);

/** A view's thresholds, behind a gear button. The popover floats so the page doesn't move. */
function Panel({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation(); // Don't also clear the view's search box.
      setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return (
    <div className="gear" ref={ref}>
      <button aria-label="Settings" aria-expanded={open} onClick={() => setOpen(!open)}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <circle cx="12" cy="12" r="3" />
          <circle cx="12" cy="12" r="7" />
          <path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9 7 7M17 17l2.1 2.1M19.1 4.9 17 7M7 17l-2.1 2.1" />
        </svg>
      </button>
      {open && <div className="popover">{children}</div>}
    </div>
  );
}

export function SourceSettingsPanel({ s, onChange }: { s: SourceSettings; onChange: (p: Partial<SourceSettings>) => void }) {
  return (
    <Panel>
      {feeField(s.feePct, (feePct) => onChange({ feePct }), "a route")}
      {hopsField(s.maxHops, (maxHops) => onChange({ maxHops }), "routes")}
      {volumeField(s.minLiquidityDiv, (minLiquidityDiv) => onChange({ minLiquidityDiv }))}
      {suspectField(s.suspectPct, (suspectPct) => onChange({ suspectPct }))}
    </Panel>
  );
}

export function ArbSettingsPanel({ s, onChange }: { s: ArbSettings; onChange: (p: Partial<ArbSettings>) => void }) {
  return (
    <Panel>
      {feeField(s.feePct, (feePct) => onChange({ feePct }), "a loop")}
      {volumeField(s.minLiquidityDiv, (minLiquidityDiv) => onChange({ minLiquidityDiv }))}
      {activityField(s.minActivity, (minActivity) => onChange({ minActivity }))}
      {perGoldField(s.minPerGoldEx, (minPerGoldEx) => onChange({ minPerGoldEx }))}
      {suspectField(s.suspectPct, (suspectPct) => onChange({ suspectPct }))}
    </Panel>
  );
}

export function FlipSettingsPanel({ s, onChange }: { s: FlipSettings; onChange: (p: Partial<FlipSettings>) => void }) {
  return (
    <Panel>
      {feeField(s.feePct, (feePct) => onChange({ feePct }), "a flip (it is paid twice: buy, then sell back)")}
      {volumeField(s.minLiquidityDiv, (minLiquidityDiv) => onChange({ minLiquidityDiv }))}
      {activityField(s.minActivity, (minActivity) => onChange({ minActivity }))}
      <Num
        label="Min crossings"
        tip="How many times the hourly price must cross its own median during the window. A real flip goes back and forth; a single dip that recovered crosses once. Lower it (2-3) to see more candidates, raise it to demand steadier oscillation."
        hint="Price must swing back and forth at least this often"
        value={s.minCrossings}
        onChange={(n) => onChange({ minCrossings: Math.max(1, Math.round(n)) })}
      />
      {perGoldField(s.minPerGoldEx, (minPerGoldEx) => onChange({ minPerGoldEx }))}
    </Panel>
  );
}

export function OverviewSettingsPanel({ s, onChange }: { s: OverviewSettings; onChange: (p: Partial<OverviewSettings>) => void }) {
  return (
    <Panel>
      <Num
        label="Min profit (div)"
        tip="The Best opportunities list hides any loop or flip that would earn you less than this many divines from your own stack (after slippage, capped at 10% of the market). Raise it to cut out small stuff; lower it to see everything."
        hint="Hide opportunities that pay less than this"
        value={s.minProfitDiv}
        step={0.1}
        onChange={(n) => onChange({ minProfitDiv: Math.max(0, n) })}
      />
    </Panel>
  );
}

/** Shown above Arbitrage and Flips: thresholds only take effect when the user recalculates, because the full-market search is slow. */
export function ApplyBar({ pending, busy, onApply }: { pending: boolean; busy: boolean; onApply: () => void }) {
  if (!pending && !busy) return null;
  return (
    <div className={busy ? "banner-busy" : "banner-warn"}>
      {busy ? (
        <span>Recalculating every loop and flip in the market… this can take a few seconds and the app may be unresponsive until it finishes.</span>
      ) : (
        <>
          <span>
            <b>Settings changed but not applied.</b> The results below still use the previous settings. Recalculating searches the whole market and can take a few seconds.
          </span>
          <button onClick={onApply}>Recalculate</button>
        </>
      )}
    </div>
  );
}
