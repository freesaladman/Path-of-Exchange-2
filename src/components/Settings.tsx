import { useState } from "react";
import { api, type Status } from "../api";
import { downloadNames } from "../names";
import type { UiSettings } from "../settings";

interface Props {
  s: UiSettings;
  status: Status;
  backfillDays: string;
  onChange: (patch: Partial<UiSettings>) => void;
  onRefresh: () => void;
}

function Num({ label, hint, value, step, onChange }: { label: string; hint: string; value: number; step?: number; onChange: (n: number) => void }) {
  return (
    <label className="field">
      <span>{label}</span>
      <input type="number" step={step ?? 1} value={value} onChange={(e) => e.target.value !== "" && onChange(Number(e.target.value))} />
      <small>{hint}</small>
    </label>
  );
}

export function Settings({ s, status, backfillDays, onChange, onRefresh }: Props) {
  const [names, setNames] = useState<string>("");
  const [days, setDays] = useState(backfillDays);

  const refreshNames = async () => {
    setNames("Downloading…");
    try {
      const { json, count } = await downloadNames();
      await api.setSetting("itemNames", json);
      setNames(`Updated ${count} item names.`);
    } catch (e) {
      setNames(`Failed: ${e}`);
    }
  };

  return (
    <section className="settings">
      <h3>Analysis</h3>
      <div className="grid">
        <Num label="Fee per hop (%)" hint="Haircut per trade for gold fees and slippage" value={s.feePct} step={0.1} onChange={(feePct) => onChange({ feePct })} />
        <Num label="Max hops" hint="Longest arbitrage loop / conversion route (3-5)" value={s.maxHops} onChange={(maxHops) => onChange({ maxHops: Math.min(5, Math.max(3, maxHops)) })} />
        <Num label="Min volume per hop (div)" hint="Ignore pairs that traded less than this over the window" value={s.minLiquidityDiv} onChange={(minLiquidityDiv) => onChange({ minLiquidityDiv })} />
        <Num label="Min activity (%)" hint="Pairs must have traded in this share of the window's hours" value={Math.round(s.minActivity * 100)} onChange={(p) => onChange({ minActivity: Math.min(100, Math.max(0, p)) / 100 })} />
      </div>

      <h3>In-app alerts</h3>
      <div className="grid">
        <Num label="Arbitrage at (%)" hint="Alert when a loop beats this profit" value={s.alertArbPct} step={0.5} onChange={(alertArbPct) => onChange({ alertArbPct })} />
        <Num label="Flip at (%)" hint="Alert when a pair's net swing beats this" value={s.alertFlipPct} step={0.5} onChange={(alertFlipPct) => onChange({ alertFlipPct })} />
        <Num label="Alert min volume (div)" hint="...and carries at least this much volume" value={s.alertMinLiquidityDiv} onChange={(alertMinLiquidityDiv) => onChange({ alertMinLiquidityDiv })} />
      </div>

      <h3>Data</h3>
      <div className="grid">
        <label className="field">
          <span>Backfill (days)</span>
          <input type="number" value={days} onChange={(e) => setDays(e.target.value)} onBlur={() => api.setSetting("backfillDays", days).then(onRefresh)} />
          <small>How far back to collect for a tracked league (capped at league start)</small>
        </label>
      </div>
      <h4>Tracked leagues</h4>
      <p className="muted small">Tracking a league downloads its history. Only tracked leagues are stored. Private leagues are hidden.</p>
      <table className="narrow">
        <tbody>
          {status.leagues.filter((l) => l.tracked || !/\(PL\d+\)$/.test(l.name)).map((l) => (
            <tr key={l.name}>
              <td>
                <label>
                  <input type="checkbox" checked={l.tracked} onChange={(e) => api.setTracked(l.name, e.target.checked).then(onRefresh)} /> {l.name}
                </label>
              </td>
              <td className="r muted">{l.hoursFetched ? `${l.hoursFetched} h stored` : ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>
        <button onClick={refreshNames}>Refresh item names</button> <span className="muted small">{names}</span>
      </p>
      <p className="muted small">Database: {status.dbPath}</p>
    </section>
  );
}
