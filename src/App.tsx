import { useCallback, useEffect, useRef, useState } from "react";
import type { Update } from "@tauri-apps/plugin-updater";
import { DataDirSetup } from "./components/DataDir";
import { findUpdate, installAndRestart } from "./updater";
import { api, type Status } from "./api";
import { CycleList, Arbitrage } from "./components/Arbitrage";
import { FlipList, Flips } from "./components/Flips";
import { AppUpdater } from "./components/AppUpdater";
import { Portfolio } from "./components/Portfolio";
import { Settings } from "./components/Settings";
import { Source } from "./components/Source";
import { Trends } from "./components/Trends";
import { ago, num, pct, when } from "./format";
import { BASES, nameOf, loadStoredNames } from "./names";
import { Money, MoneyLegend } from "./components/Money";
import { parseSettings, type ArbSettings, type FlipSettings, type SourceSettings, type UiSettings, type WindowKey } from "./settings";
import { useMarket, type MarketView } from "./useMarket";

const TABS = ["Overview", "Portfolio", "Source", "Arbitrage", "Flips", "Trends", "Settings"] as const;
type Tab = (typeof TABS)[number];
const WINDOWS: WindowKey[] = ["1h", "6h", "24h", "7d", "30d", "league"];

interface Alert {
  key: string;
  text: string;
  tab: Tab;
}

export default function App() {
  const [status, setStatus] = useState<Status | null>(null);
  const [s, setS] = useState<UiSettings | null>(null);
  const [backfillDays, setBackfillDays] = useState("120");
  const [holdings, setHoldings] = useState<Record<string, number>>({});
  const [tab, setTab] = useState<Tab>("Overview");
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const seen = useRef(new Set<string>());

  const refresh = useCallback(() => api.status().then(setStatus), []);

  // Check GitHub Releases for a newer version once at launch.
  const [newVersion, setNewVersion] = useState<Update | null>(null);
  const [updating, setUpdating] = useState<string | null>(null);
  useEffect(() => {
    findUpdate()
      .then(setNewVersion)
      .catch(() => {}); // Offline or no releases yet: stay quiet; Settings has a manual check.
  }, []);

  useEffect(() => {
    api.settings().then((kv) => {
      loadStoredNames(kv.itemNames);
      setS(parseSettings(kv.ui));
      if (kv.backfillDays) setBackfillDays(kv.backfillDays);
    });
    api.holdings().then(setHoldings);
    refresh();
    const un = api.onSync((sync) => {
      setStatus((cur) => (cur ? { ...cur, sync } : cur));
      // League hour counts change as data lands; refetch cheaply when a chunk finishes.
      refresh();
    });
    return () => {
      un.then((f) => f());
    };
  }, [refresh]);

  const update = (patch: Partial<UiSettings>) =>
    setS((cur) => {
      const next = { ...cur!, ...patch };
      api.setSetting("ui", JSON.stringify(next));
      return next;
    });

  const patchTab = <K extends "source" | "arb" | "flip">(key: K) => (patch: Partial<UiSettings[K]>) => update({ [key]: { ...s![key], ...patch } } as Partial<UiSettings>);

  const tracked = status?.leagues.filter((l) => l.tracked) ?? [];
  const league = tracked.find((l) => l.name === s?.league) ?? tracked[0];
  const { view, error, loading } = useMarket(league, s ?? parseSettings(undefined), holdings);

  // Raise in-app alerts for opportunities we haven't flagged yet this session.
  useEffect(() => {
    if (!view || !s) return;
    const fresh: Alert[] = [];
    const add = (key: string, text: string, t: Tab) => {
      if (seen.current.has(key)) return;
      seen.current.add(key);
      fresh.push({ key, text, tab: t });
    };
    for (const c of view.cycles) {
      if (!c.suspect && c.profit * 100 >= s.alertArbPct && c.bottleneck >= s.alertMinLiquidityDiv)
        add(`arb:${c.path.join(">")}`, `Loop ${pct(c.profit)}: ${c.path.map((id) => nameOf(view.metaOf(id))).join(" → ")}`, "Arbitrage");
    }
    for (const f of view.flips) {
      if (f.net * 100 >= s.alertFlipPct && f.liquidity >= s.alertMinLiquidityDiv)
        add(`flip:${f.pair.a}-${f.pair.b}`, `Flip ${pct(f.net)}: ${nameOf(view.metaOf(f.pair.a))} / ${nameOf(view.metaOf(f.pair.b))}`, "Flips");
    }
    if (fresh.length) setAlerts((cur) => [...fresh.slice(0, 8), ...cur].slice(0, 20));
  }, [view, s]);

  if (!status || !s) return <div className="boot">Loading…</div>;
  const sync = status.sync;

  return (
    <div className="app">
      {status.needsSetup && <DataDirSetup status={status} onDone={() => window.location.reload()} />}
      {newVersion && (
        <div className="update-bar">
          <span>
            Version <b>{newVersion.version}</b> is available.
          </span>
          <button
            disabled={updating !== null}
            onClick={() => {
              setUpdating("Downloading…");
              installAndRestart(newVersion, (p) => setUpdating(`Downloading… ${p}%`)).catch((e) => setUpdating(`Update failed: ${e}`));
            }}
          >
            Update & restart
          </button>
          <span className="muted small">{updating}</span>
          <span className="spacer" />
          <button className="link" onClick={() => setNewVersion(null)}>
            later
          </button>
        </div>
      )}
      <header>
        <h1>Path of Exchange 2</h1>
        <select value={league?.name ?? ""} onChange={(e) => update({ league: e.target.value })}>
          {tracked.length === 0 && <option value="">(no league yet)</option>}
          {tracked.map((l) => (
            <option key={l.name}>{l.name}</option>
          ))}
        </select>
        <div className="seg">
          {WINDOWS.map((w) => (
            <button key={w} className={s.window === w ? "on" : ""} onClick={() => update({ window: w })}>
              {w}
            </button>
          ))}
        </div>
        <MoneyLegend rates={view?.rates} />
        <span className="spacer" />
        <SyncPill status={status} onSync={() => api.syncNow()} />
      </header>

      {alerts.length > 0 && (
        <div className="alerts">
          {alerts.map((a) => (
            <div key={a.key} className="alert">
              <button className="link" onClick={() => setTab(a.tab)}>
                {a.text}
              </button>
              <button className="x" onClick={() => setAlerts((cur) => cur.filter((x) => x.key !== a.key))}>
                ×
              </button>
            </div>
          ))}
          <button className="link small" onClick={() => setAlerts([])}>
            dismiss all
          </button>
        </div>
      )}

      <nav>
        {TABS.map((t) => (
          <button key={t} className={tab === t ? "on" : ""} onClick={() => setTab(t)}>
            {t}
          </button>
        ))}
        {loading && <span className="muted small">crunching…</span>}
        {view && (
          <span className="muted small right">
            {when(view.from)} → {when(view.to)} · {view.market.pairs.length} pairs
          </span>
        )}
      </nav>

      <main>
        {error && <p className="bad">{error}</p>}
        {tab === "Settings" ? (
          <Settings s={s} status={status} backfillDays={backfillDays} onChange={update} onRefresh={refresh} />
        ) : !view ? (
          <p className="muted">{sync.phase === "idle" ? "No data for this league yet." : "Collecting data… results appear as soon as the first hours land."}</p>
        ) : tab === "Overview" ? (
          <Overview v={view} go={setTab} />
        ) : tab === "Arbitrage" ? (
          <Arbitrage v={view} settings={s.arb} onSettings={patchTab("arb") as (p: Partial<ArbSettings>) => void} />
        ) : tab === "Flips" ? (
          <Flips v={view} settings={s.flip} onSettings={patchTab("flip") as (p: Partial<FlipSettings>) => void} />
        ) : tab === "Trends" ? (
          <Trends v={view} league={league!.name} />
        ) : tab === "Source" ? (
          <Source v={view} settings={s.source} onSettings={patchTab("source") as (p: Partial<SourceSettings>) => void} holdings={holdings} />
        ) : (
          <Portfolio v={view} league={league!.name} settings={s.source} holdings={holdings} onHoldings={setHoldings} />
        )}
      </main>

      <footer>
        <span>This product isn't affiliated with or endorsed by Grinding Gear Games in any way. Data: pathofexile.com currency exchange API (hourly, ~1h behind).</span>
        <AppUpdater />
      </footer>
    </div>
  );
}

function SyncPill({ status, onSync }: { status: Status; onSync: () => void }) {
  const { sync } = status;
  const busy = sync.phase !== "idle";
  return (
    <div className={`pill ${sync.error ? "err" : busy ? "busy" : ""}`} title={sync.error ?? ""}>
      {sync.error ? "sync error" : busy ? `${sync.phase}${sync.total > 1 ? ` ${sync.done}/${sync.total}h` : ""}` : sync.latestTs ? `data to ${ago(sync.latestTs + 3600)}` : "idle"}
      <button className="link" onClick={onSync} disabled={busy}>
        ↻
      </button>
    </div>
  );
}

function Overview({ v, go }: { v: MarketView; go: (t: Tab) => void }) {
  const price = (meta: string) => {
    const id = v.idOf(meta);
    return id === undefined ? undefined : v.values.get(id);
  };
  const ex = price(BASES.exalted);
  const chaos = price(BASES.chaos);
  const liquid = [...v.liquidity].sort((a, b) => b[1] - a[1]).slice(0, 8);
  const movers = v.trends.slice(0, 8);
  return (
    <section className="overview">
      <div className="cards">
        <div className="card">
          <small>1 Divine</small>
          <b>{ex ? num(1 / ex) : "-"} ex</b>
          <b>{chaos ? num(1 / chaos) : "-"} c</b>
        </div>
        <div className="card">
          <small>Arbitrage loops</small>
          <b>{v.cycles.filter((c) => !c.suspect).length}</b>
          <span className="muted">best {v.cycles[0] ? pct(v.cycles[0].profit) : "-"}</span>
        </div>
        <div className="card">
          <small>Flip candidates</small>
          <b>{v.flips.length}</b>
          <span className="muted">best {v.flips[0] ? pct(v.flips[0].net) : "-"}</span>
        </div>
        <div className="card">
          <small>Window</small>
          <b>{v.hours}h</b>
          <span className="muted">{v.market.pairs.length} active pairs</span>
        </div>
      </div>
      <div className="two">
        <div>
          <h3 onClick={() => go("Arbitrage")}>Loops through your holdings ›</h3>
          <CycleList v={v} cycles={v.cycles.slice(0, 5)} />
        </div>
        <div>
          <h3 onClick={() => go("Flips")}>Flips on your holdings ›</h3>
          <FlipList v={v} flips={v.flips.slice(0, 5)} />
        </div>
      </div>
      <div className="two">
        <div>
          <h3>Most traded</h3>
          <table>
            <tbody>
              {liquid.map(([id, l]) => (
                <tr key={id}>
                  <td>{nameOf(v.metaOf(id))}</td>
                  <td className="r">
                    <Money v={v} div={v.values.get(id) ?? 0} />
                  </td>
                  <td className="r muted" title="Traded in the window">
                    vol <Money v={v} div={l} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div>
          <h3 onClick={() => go("Trends")}>Your biggest movers ›</h3>
          <table>
            <tbody>
              {movers.map((t) => (
                <tr key={t.item}>
                  <td>{nameOf(v.metaOf(t.item))}</td>
                  <td className="r">
                    <Money v={v} div={t.end} />
                  </td>
                  <td className={`r ${t.change >= 0 ? "good" : "bad"}`}>{pct(t.change)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
