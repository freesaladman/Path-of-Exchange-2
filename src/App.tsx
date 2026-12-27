import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Update } from "@tauri-apps/plugin-updater";
import { DataDirSetup } from "./components/DataDir";
import { findUpdate, installAndRestart } from "./updater";
import { api, type Status } from "./api";
import { holdingEdits } from "./holdingEdits";
import { Arbitrage } from "./components/Arbitrage";
import { Flips } from "./components/Flips";
import { parsePins, type Pin, type PinDraft } from "./analytics/pins";
import { PinContext } from "./components/PinButton";
import { Pins } from "./components/Pins";
import { OverviewSettingsPanel } from "./components/Fields";
import { AppUpdater } from "./components/AppUpdater";
import { Portfolio } from "./components/Portfolio";
import { Settings } from "./components/Settings";
import { Source } from "./components/Source";
import { parseItemText } from "./itemText";
import { useQuickAdd } from "./useQuickAdd";
import { Trends } from "./components/Trends";
import { ago, orderText, pct, when } from "./format";
import { nameOf, loadStoredNames } from "./names";
import { Money, MoneyLegend } from "./components/Money";
import { parseSettings, WINDOWS, type ArbSettings, type FlipSettings, type OverviewSettings, type SourceSettings, type UiSettings } from "./settings";
import { scopeOf, useMarket, type MarketView } from "./useMarket";

const TABS = ["Overview", "Portfolio", "Source", "Arbitrage", "Flips", "Pinned", "Trends", "Settings"] as const;
type Tab = (typeof TABS)[number];

interface Alert {
  key: string;
  text: string;
  tab: Tab;
}

export default function App() {
  const [status, setStatus] = useState<Status | null>(null);
  const [s, setS] = useState<UiSettings | null>(null);
  const [backfillDays, setBackfillDays] = useState("14");
  const [holdings, setHoldings] = useState<Record<string, number>>({});
  const [editHoldings, setEditor] = useState<ReturnType<typeof holdingEdits>>();
  const [holdingsError, setHoldingsError] = useState("");
  const [tab, setTab] = useState<Tab>("Overview");
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const seen = useRef(new Set<string>());
  const alertScope = useRef("");

  const [pins, setPins] = useState<Pin[] | null>(null);
  // The last pin or removal, offered back for a few seconds.
  const [toast, setToast] = useState<{ id: number; text: string; undo: () => void } | null>(null);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(timer);
  }, [toast]);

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
      setPins(parsePins(kv.pins));
    });
    let live = true;
    api.holdings().then((initial) => {
      if (!live) return;
      setHoldings(initial);
      setEditor(() => holdingEdits(initial, api.setHolding, setHoldings));
    }).catch((error) => { if (live) setHoldingsError(String(error)); });
    refresh();
    const un = api.onSync((sync) => {
      setStatus((cur) => (cur ? { ...cur, sync } : cur));
      // League hour counts change as data lands; refetch cheaply when a chunk finishes.
      refresh();
    });
    return () => {
      live = false;
      un.then((f) => f());
    };
  }, [refresh]);

  const update = (patch: Partial<UiSettings>) =>
    setS((cur) => {
      const next = { ...cur!, ...patch };
      api.setSetting("ui", JSON.stringify(next));
      return next;
    });

  const patchTab = <K extends "source" | "arb" | "flip" | "overview">(key: K) => (patch: Partial<UiSettings[K]>) => update({ [key]: { ...s![key], ...patch } } as Partial<UiSettings>);

  const tracked = status?.leagues.filter((l) => l.tracked) ?? [];
  const league = tracked.find((l) => l.name === s?.league) ?? tracked[0];
  // Arbitrage and flip thresholds drive a slow whole-market search, so they only apply when the user recalculates.
  const [applied, setApplied] = useState<{ arb: ArbSettings; flip: FlipSettings } | null>(null);
  const [recalculating, setRecalculating] = useState(false);
  useEffect(() => {
    if (s && !applied) setApplied({ arb: s.arb, flip: s.flip });
  }, [s, applied]);
  const effective = useMemo(() => {
    const base = s ?? parseSettings(undefined);
    return applied ? { ...base, arb: applied.arb, flip: applied.flip } : base;
  }, [s, applied]);
  const pendingArb = !!s && !!applied && JSON.stringify(s.arb) !== JSON.stringify(applied.arb);
  const pendingFlip = !!s && !!applied && JSON.stringify(s.flip) !== JSON.stringify(applied.flip);
  const applyThresholds = () => {
    if (!s) return;
    setRecalculating(true);
    // Let the "recalculating" banner paint before the search blocks the UI.
    setTimeout(() => {
      setApplied({ arb: s.arb, flip: s.flip });
      setTimeout(() => setRecalculating(false), 0);
    }, 60);
  };
  const { view, error, loading } = useMarket(league, effective, holdings);

  const quickAdd = useQuickAdd(editHoldings, view?.idOf);
  // Listens here rather than on the Portfolio tab, so copies count whichever tab is open.
  const importCopied = useRef(quickAdd.importStacks);
  importCopied.current = quickAdd.importStacks;
  const watching = !!s?.watchClipboard && !!editHoldings;
  useEffect(() => {
    if (!watching) return;
    const un = api.onItemCopied((text) => importCopied.current(parseItemText(text)));
    void un.then(() => api.setClipboardWatch(true));
    return () => {
      void un.then((stop) => {
        stop();
        return api.setClipboardWatch(false);
      });
    };
  }, [watching]);

  const changePins = (next: (cur: Pin[]) => Pin[]) =>
    setPins((cur) => {
      const list = next(cur ?? []);
      api.setSetting("pins", JSON.stringify(list));
      return list;
    });
  const addPin = (draft: PinDraft) => {
    // The view can still hold the last league or window while the next one loads.
    if (!view || !pins) return;
    const [pinLeague, window] = view.scope.split("|");
    const feePct = draft.kind === "loop" ? effective.arb.feePct : draft.kind === "flip" ? effective.flip.feePct : effective.source.feePct;
    const pin: Pin = { ...draft, id: crypto.randomUUID(), pinnedAt: Date.now(), league: pinLeague, window, dataTo: view.to, feePct };
    changePins((cur) => [...cur, pin]);
    setToast({ id: pin.pinnedAt, text: "Pinned", undo: () => changePins((cur) => cur.filter((p) => p.id !== pin.id)) });
  };
  const removePin = (pin: Pin) => {
    changePins((cur) => cur.filter((p) => p.id !== pin.id));
    setToast({ id: Date.now(), text: "Pin removed", undo: () => changePins((cur) => [...cur, pin]) });
  };
  const leaguePins = pins?.filter((p) => p.league === league?.name) ?? [];

  // Raise in-app alerts for opportunities we haven't flagged yet. A new league or window starts over.
  const scope = s ? scopeOf(league?.name, s.window) : "";
  useEffect(() => {
    if (alertScope.current !== scope) {
      alertScope.current = scope;
      seen.current.clear();
      setAlerts([]);
    }
    // The view still holds the previous window's data until the new load finishes.
    if (!view || !s || view.scope !== scope) return;
    const fresh: Alert[] = [];
    const add = (key: string, text: string, t: Tab) => {
      if (seen.current.has(key)) return;
      seen.current.add(key);
      fresh.push({ key, text, tab: t });
    };
    for (const c of view.cycles) {
      if (c.plan.mine && !c.suspect && c.plan.net * 100 >= s.alertArbPct && c.bottleneck >= s.alertMinLiquidityDiv)
        add(`arb:${c.path.join(">")}`, `Loop ${pct(c.plan.net)}: ${c.plan.path.map((id) => nameOf(view.metaOf(id))).join(" → ")}`, "Arbitrage");
    }
    for (const f of view.flips) {
      if (f.plan.mine && f.plan.net * 100 >= s.alertFlipPct && f.liquidity >= s.alertMinLiquidityDiv)
        add(`flip:${f.pair.a}-${f.pair.b}`, `Flip ${pct(f.plan.net)}: ${nameOf(view.metaOf(f.pair.a))} / ${nameOf(view.metaOf(f.pair.b))}`, "Flips");
    }
    if (fresh.length) setAlerts((cur) => [...fresh.slice(0, 8), ...cur].slice(0, 20));
  }, [view, s, scope]);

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
            {t === "Pinned" && leaguePins.length > 0 && ` (${leaguePins.length})`}
          </button>
        ))}
        {loading && <span className="muted small">crunching…</span>}
        {view && (
          <span className="muted small right">
            {when(view.from)} → {when(view.to)} · {view.market.pairs.length} pairs
          </span>
        )}
      </nav>

      <PinContext.Provider value={addPin}>
      <main>
        {error && <p className="bad">{error}</p>}
        {tab === "Settings" ? (
          <Settings s={s} status={status} backfillDays={backfillDays} onChange={update} onRefresh={refresh} />
        ) : !view ? (
          <p className="muted">{sync.phase === "idle" ? "No data for this league yet." : "Collecting data… results appear as soon as the first hours land."}</p>
        ) : tab === "Overview" ? (
          <Overview v={view} go={setTab} settings={s.overview} onSettings={patchTab("overview") as (p: Partial<OverviewSettings>) => void} />
        ) : tab === "Arbitrage" ? (
          <Arbitrage v={view} settings={s.arb} onSettings={patchTab("arb") as (p: Partial<ArbSettings>) => void} pending={pendingArb} busy={recalculating} onApply={applyThresholds} />
        ) : tab === "Flips" ? (
          <Flips v={view} settings={s.flip} onSettings={patchTab("flip") as (p: Partial<FlipSettings>) => void} pending={pendingFlip} busy={recalculating} onApply={applyThresholds} />
        ) : tab === "Pinned" ? (
          view.scope === scope ? <Pins v={view} pins={leaguePins} window={s.window} onRemove={removePin} /> : <p className="muted">Loading prices…</p>
        ) : tab === "Trends" ? (
          <Trends v={view} league={league!.name} />
        ) : tab === "Source" ? (
          <Source v={view} settings={s.source} onSettings={patchTab("source") as (p: Partial<SourceSettings>) => void} holdings={holdings} />
        ) : editHoldings ? (
          <Portfolio v={view} league={league!.name} holdings={holdings} editHoldings={editHoldings} quickAdd={quickAdd} watchClipboard={status.clipboardWatchSupported ? s.watchClipboard : undefined} onWatchClipboard={(watchClipboard) => update({ watchClipboard })} />
        ) : (
          <p className="muted">{holdingsError ? `Couldn't load holdings: ${holdingsError}` : "Loading holdings…"}</p>
        )}
      </main>
      </PinContext.Provider>

      {toast && (
        <div className="toast" key={toast.id} role="status">
          <span>{toast.text}</span>
          <button
            className="link"
            onClick={() => {
              toast.undo();
              setToast(null);
            }}
          >
            Undo
          </button>
        </div>
      )}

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

type Opportunity = { key: string; kind: "Loop" | "Flip"; tab: Tab; text: string; orders: number; pct: number; gainDiv: number };

function Overview({ v, go, settings, onSettings }: { v: MarketView; go: (t: Tab) => void; settings: OverviewSettings; onSettings: (p: Partial<OverviewSettings>) => void }) {
  const name = (id: number) => nameOf(v.metaOf(id));
  // Loops and flips side by side, ranked by what your own stack would earn.
  const best = useMemo(() => {
    const all: Opportunity[] = [
      ...v.cycles
        .filter((c) => c.plan.mine && !c.suspect)
        .map((c) => ({ key: "l" + c.path.join(">"), kind: "Loop" as const, tab: "Arbitrage" as Tab, text: orderText(c.plan.path, c.plan.amounts, name), orders: c.plan.orders, pct: c.plan.net, gainDiv: c.plan.gainDiv })),
      ...v.flips.filter((f) => f.plan.mine).map((f) => ({ key: `f${f.pair.a}-${f.pair.b}`, kind: "Flip" as const, tab: "Flips" as Tab, text: orderText([f.plan.side, f.plan.other, f.plan.side], [f.plan.spend, f.plan.buys, f.plan.end], name), orders: f.plan.orders, pct: f.plan.net, gainDiv: f.plan.gainDiv })),
    ];
    return all.filter((o) => o.gainDiv >= settings.minProfitDiv).sort((x, y) => y.gainDiv - x.gainDiv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v, settings.minProfitDiv]);
  const liquid = [...v.liquidity].sort((a, b) => b[1] - a[1]).slice(0, 8);
  const movers = v.trends.slice(0, 8);
  return (
    <section className="overview">
      <div className="row">
        <h3>Best opportunities</h3>
        <OverviewSettingsPanel s={settings} onChange={onSettings} />
      </div>
      {best.length === 0 ? (
        <p className="muted">{v.held.size ? "Nothing you hold clears the minimum profit in this window." : "Add holdings on the Portfolio tab to see loops and flips."}</p>
      ) : (
        <table>
          <tbody>
            {best.slice(0, 5).map((o) => (
              <tr key={o.key} className="clickable" onClick={() => go(o.tab)} title={`Open ${o.tab}`}>
                <td className="muted">{o.kind}</td>
                <td>{o.text} <span className="muted small">&middot; {o.orders.toLocaleString()}&times;</span></td>
                <td className="r good">{pct(o.pct)}</td>
                <td className="r">
                  <Money v={v} div={o.gainDiv} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {best.length > 5 && <p className="muted small">+{best.length - 5} more on the Arbitrage and Flips tabs.</p>}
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
