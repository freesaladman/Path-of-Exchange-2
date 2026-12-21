import { useState } from "react";
import { api, type Status } from "../api";
import { downloadNames } from "../names";
import { appVersion, findUpdate, installAndRestart } from "../updater";
import { DataDirSetting } from "./DataDir";
import { useEffect } from "react";
import type { UiSettings } from "../settings";

interface Props {
  s: UiSettings;
  status: Status;
  backfillDays: string;
  onChange: (patch: Partial<UiSettings>) => void;
  onRefresh: () => void;
}

/** A "?" badge that shows a plain-English explanation on hover. */
export function Tip({ text }: { text: string }) {
  return (
    <span className="tip" tabIndex={0} data-tip={text}>
      ?
    </span>
  );
}

function Num({ label, hint, tip, value, step, onChange }: { label: string; hint: string; tip: string; value: number; step?: number; onChange: (n: number) => void }) {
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

export function Settings({ s, status, backfillDays, onChange, onRefresh }: Props) {
  const [names, setNames] = useState<string>("");
  const [days, setDays] = useState(backfillDays);
  const [version, setVersion] = useState("");
  const [updateMsg, setUpdateMsg] = useState("");
  useEffect(() => {
    appVersion().then(setVersion);
  }, []);
  const checkUpdates = async () => {
    setUpdateMsg("Checking…");
    try {
      const u = await findUpdate();
      if (!u) return setUpdateMsg("You're on the latest version.");
      setUpdateMsg(`Installing ${u.version}…`);
      await installAndRestart(u, (p) => setUpdateMsg(`Downloading ${u.version}… ${p}%`));
    } catch (e) {
      setUpdateMsg(`Couldn't check: ${e}`);
    }
  };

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
        <Num label="Fee per hop (%)" tip="Every trade on the exchange costs a little: the gold fee, plus usually getting a slightly worse rate than the average. This setting knocks that % off each trade in a route or loop. Example: at 0.5%, a 3-trade loop must make more than ~1.5% just to break even. Raise it to only see opportunities that clear a bigger safety margin." hint="Haircut per trade for gold fees and slippage" value={s.feePct} step={0.1} onChange={(feePct) => onChange({ feePct })} />
        <Num label="Max hops" tip="The most trades in a row the app will chain together, e.g. Chaos → Exalted → Omen → Divine is 3 hops. More hops can find better routes but each one adds fees and risk that a price moves while you're mid-way. 3 or 4 is sensible." hint="Longest arbitrage loop / conversion route (3-5)" value={s.maxHops} onChange={(maxHops) => onChange({ maxHops: Math.min(5, Math.max(3, maxHops)) })} />
        <Num label="Min volume per hop (div)" tip="Ignores any market that traded less than this much (in divines) during the selected window. Thin markets show fake-looking deals because one odd trade sets the price, and you can't actually trade much in them. Raise it for safer, bigger markets; lower it to see more niche items." hint="Ignore pairs that traded less than this over the window" value={s.minLiquidityDiv} onChange={(minLiquidityDiv) => onChange({ minLiquidityDiv })} />
        <Num label="Min activity (%)" tip="A market must have traded in at least this share of the window's hours to count. At 50% on a 24h window, a pair needs trades in 12+ different hours. Filters out markets that only woke up once, which is where most bogus prices come from." hint="Pairs must have traded in this share of the window's hours" value={Math.round(s.minActivity * 100)} onChange={(p) => onChange({ minActivity: Math.min(100, Math.max(0, p)) / 100 })} />
      </div>

      <h3>In-app alerts</h3>
      <div className="grid">
        <Num label="Arbitrage at (%)" tip="Pop an in-app alert when a trade loop through your holdings makes at least this much profit after fees." hint="Alert when a loop beats this profit" value={s.alertArbPct} step={0.5} onChange={(alertArbPct) => onChange({ alertArbPct })} />
        <Num label="Flip at (%)" tip="Pop an in-app alert when a pair you hold swings enough that buying low and selling back high would net at least this much after fees." hint="Alert when a pair's net swing beats this" value={s.alertFlipPct} step={0.5} onChange={(alertFlipPct) => onChange({ alertFlipPct })} />
        <Num label="Alert min volume (div)" tip="Only alert if the market behind the opportunity traded at least this many divines in the window, so you don't get pinged about deals too small to matter." hint="...and carries at least this much volume" value={s.alertMinLiquidityDiv} onChange={(alertMinLiquidityDiv) => onChange({ alertMinLiquidityDiv })} />
      </div>

      <h3>Data</h3>
      <div className="grid">
        <DataDirSetting status={status} onChange={() => window.location.reload()} />
        <label className="field">
          <span>
            Backfill (days) <Tip text="How much history to download for a tracked league, counting back from now. It never goes earlier than the league's start. More history means longer charts and better trend stats, at about 3 MB per day." />
          </span>
          <input type="number" value={days} onChange={(e) => setDays(e.target.value)} onBlur={() => api.setSetting("backfillDays", days).then(onRefresh)} />
          <small>How far back to collect for a tracked league (capped at league start)</small>
        </label>
      </div>
      <h4>
        Tracked leagues <Tip text="Which leagues the app collects data for. Ticking one downloads its history in the background. Only tracked leagues are stored, which keeps the database small. You'll usually want just the current trade league." />
      </h4>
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
        <button onClick={refreshNames}>Refresh item names</button> <Tip text="Downloads the latest item names from the community game-data export. Use it after a patch or new league adds items, if some show up with odd names." /> <span className="muted small">{names}</span>
      </p>
      <p className="muted small">Database: {status.dbPath}</p>

      <h3>Updates</h3>
      <p>
        Version {version} <button onClick={checkUpdates}>Check for updates</button> <span className="muted small">{updateMsg}</span>
      </p>
    </section>
  );
}
