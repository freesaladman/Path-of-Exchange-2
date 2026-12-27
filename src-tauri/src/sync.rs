//! Background collector. While the app is open it backfills tracked leagues newest-first,
//! then picks up each new hour as GGG publishes it, and rolls old hours into daily bars.

use std::collections::{BTreeMap, HashMap};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use anyhow::Result;
use serde::Serialize;
use tauri::{AppHandle, Emitter};
use tokio::sync::Notify;

use crate::api::{Client, HourDigest, STREAM_START};
use crate::db::{Db, DAY, HOUR};

const HOURLY_RETENTION_DAYS: i64 = 14;
const DEFAULT_BACKFILL_DAYS: i64 = 14;
const PUBLISH_DELAY_SECS: i64 = 6 * 60;
const PARALLEL_FETCHES: usize = 4;

#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct SyncStatus {
    pub phase: String,
    pub done: usize,
    pub total: usize,
    pub latest_ts: Option<i64>,
    pub error: Option<String>,
}

pub struct Shared {
    pub db: Mutex<Db>,
    pub status: Mutex<SyncStatus>,
    pub wake: Notify,
    pub client: Client,
    /// Bumped when the database is swapped out (import or move). A sync run belongs to the
    /// database it started on; its league ids mean nothing in another.
    pub generation: AtomicU64,
}

impl Shared {
    /// The database, unless it has been swapped since `generation` was read.
    fn db_for(&self, generation: u64) -> Option<MutexGuard<'_, Db>> {
        let db = self.db.lock().unwrap();
        (self.generation.load(Ordering::SeqCst) == generation).then_some(db)
    }

    /// Call while holding the database lock, after swapping its contents. Ends the running
    /// sync before it writes anything more and starts a fresh one.
    pub fn database_swapped(&self) {
        self.generation.fetch_add(1, Ordering::SeqCst);
        self.status.lock().unwrap().latest_ts = None;
        self.wake.notify_one();
    }
}

pub fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}

/// Start of the newest hour GGG should have published by `now`.
pub fn head_hour(now: i64) -> i64 {
    let current = now - now.rem_euclid(HOUR);
    if now - current >= PUBLISH_DELAY_SECS {
        current - HOUR
    } else {
        current - 2 * HOUR
    }
}

/// Picks the main trade league: the busiest one that isn't Standard, hardcore, SSF or Early Access.
pub fn default_league(counts: &HashMap<String, i64>) -> Option<String> {
    let softcore = |n: &str| {
        let l = n.to_lowercase();
        !(l.contains("standard") || l.starts_with("hc ") || l.contains("hardcore") || l.contains("ssf") || l.contains("early access"))
    };
    let best = |only_softcore: bool| {
        counts.iter().filter(|(n, _)| !only_softcore || softcore(n)).max_by_key(|(_, c)| **c).map(|(n, _)| n.clone())
    };
    best(true).or_else(|| best(false))
}

fn league_counts(d: &HourDigest) -> HashMap<String, i64> {
    let mut counts = HashMap::new();
    for m in &d.markets {
        *counts.entry(m.league.clone()).or_insert(0) += 1;
    }
    counts
}

pub async fn run(shared: Arc<Shared>, app: AppHandle) {
    loop {
        let result = tick(&shared, &app).await;
        let failed = result.is_err();
        update(&shared, &app, |s| {
            s.phase = "idle".into();
            s.error = result.err().map(|e| format!("{e:#}"));
        });
        let next_publish = head_hour(now()) + 2 * HOUR + PUBLISH_DELAY_SECS;
        let wait = if failed { 60 } else { (next_publish - now()).clamp(30, 15 * 60) };
        tokio::select! {
            _ = tokio::time::sleep(Duration::from_secs(wait as u64)) => {}
            _ = shared.wake.notified() => {}
        }
    }
}

fn update(shared: &Shared, app: &AppHandle, f: impl FnOnce(&mut SyncStatus)) {
    let snapshot = {
        let mut s = shared.status.lock().unwrap();
        f(&mut s);
        s.clone()
    };
    let _ = app.emit("sync-status", snapshot);
}

async fn tick(shared: &Shared, app: &AppHandle) -> Result<()> {
    let head = head_hour(now());
    let generation = shared.generation.load(Ordering::SeqCst);

    let Some(mut tracked) = shared.db_for(generation).map(|db| db.tracked()).transpose()? else {
        return Ok(());
    };
    if tracked.is_empty() {
        update(shared, app, |s| s.phase = "discovering".into());
        let digest = shared.client.hour(head).await?;
        let counts = league_counts(&digest);
        let Some(db) = shared.db_for(generation) else { return Ok(()) };
        for (name, c) in &counts {
            db.upsert_league(name, *c)?;
        }
        if let Some(name) = default_league(&counts) {
            db.set_tracked(&name, true)?;
        }
        tracked = db.tracked()?;
    }

    let Some(settings) = shared.db_for(generation).map(|db| db.settings()).transpose()? else {
        return Ok(());
    };
    let backfill_days = settings
        .get("backfillDays")
        .and_then(|v| v.parse::<i64>().ok())
        .unwrap_or(DEFAULT_BACKFILL_DAYS);
    let floor = head - backfill_days * DAY;

    // Which hours each tracked league still needs, keyed by hour.
    let mut needed: BTreeMap<i64, Vec<(i64, String)>> = BTreeMap::new();
    for (id, name, first_ts) in &tracked {
        let first = match first_ts {
            Some(t) => *t,
            None => {
                update(shared, app, |s| s.phase = format!("finding start of {name}"));
                let t = find_league_start(&shared.client, name, floor.max(STREAM_START), head).await?;
                let Some(db) = shared.db_for(generation) else { return Ok(()) };
                db.set_first_ts(*id, t)?;
                t
            }
        };
        let Some(have) = shared.db_for(generation).map(|db| db.fetched_hours(*id)).transpose()? else {
            return Ok(());
        };
        let mut ts = first.max(floor);
        ts -= ts.rem_euclid(HOUR);
        while ts <= head {
            if !have.contains(&ts) {
                needed.entry(ts).or_default().push((*id, name.clone()));
            }
            ts += HOUR;
        }
    }
    if needed.is_empty() {
        update(shared, app, |s| s.latest_ts = Some(head));
        return Ok(());
    }

    let total = needed.len();
    update(shared, app, |s| {
        s.phase = if total > 1 { "backfilling".into() } else { "updating".into() };
        s.done = 0;
        s.total = total;
    });

    let hours: Vec<(i64, Vec<(i64, String)>)> = needed.into_iter().rev().collect();
    let mut done = 0;
    for chunk in hours.chunks(PARALLEL_FETCHES) {
        let mut tasks = tokio::task::JoinSet::new();
        for (ts, leagues) in chunk.iter().cloned() {
            let client = shared.client.clone();
            tasks.spawn(async move { (ts, leagues, client.hour(ts).await) });
        }
        while let Some(joined) = tasks.join_next().await {
            let (ts, leagues, digest) = joined?;
            let digest = digest?;
            if digest.next_change_id <= ts {
                continue; // Not published yet; try again next tick.
            }
            let Some(mut db) = shared.db_for(generation) else { return Ok(()) };
            if ts == head {
                for (name, c) in league_counts(&digest) {
                    db.upsert_league(&name, c)?;
                }
            }
            for (league_id, name) in leagues {
                let bars: Vec<_> = digest
                    .markets
                    .iter()
                    .filter(|m| m.league == name)
                    .filter_map(|m| m.to_bar().map(|b| (m.market_pair[0].clone(), m.market_pair[1].clone(), b)))
                    .collect();
                db.insert_hour(league_id, ts, &bars)?;
            }
            done += 1;
        }
        update(shared, app, |s| {
            s.done = done;
            s.latest_ts = Some(s.latest_ts.unwrap_or(0).max(chunk[0].0));
        });
    }

    let Some(mut db) = shared.db_for(generation) else { return Ok(()) };
    db.rollup(head - HOURLY_RETENTION_DAYS * DAY)?;
    drop(db);
    update(shared, app, |s| s.latest_ts = Some(head));
    Ok(())
}

/// Binary-searches the first hour up to `hi` where `league` has markets, trying `lo` first. Assumes the
/// league trades continuously from its start, which holds for any live trade league.
async fn find_league_start(client: &Client, league: &str, lo: i64, hi: i64) -> Result<i64> {
    let has = |d: &HourDigest| d.markets.iter().any(|m| m.league == league);
    let (mut lo, mut hi) = (lo - lo.rem_euclid(HOUR), hi);
    // Already trading at the backfill floor: look further back for the real start. It is saved for
    // good, and backfill can be raised later.
    if has(&client.hour(lo).await?) {
        (lo, hi) = (STREAM_START, lo);
        if has(&client.hour(lo).await?) {
            return Ok(lo);
        }
    }
    while hi - lo > HOUR {
        let mid = lo + ((hi - lo) / HOUR / 2) * HOUR;
        if has(&client.hour(mid).await?) {
            hi = mid;
        } else {
            lo = mid;
        }
    }
    Ok(hi)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn head_hour_waits_for_publish_delay() {
        let h = 1_000 * HOUR;
        assert_eq!(head_hour(h + 60), h - 2 * HOUR);
        assert_eq!(head_hour(h + PUBLISH_DELAY_SECS), h - HOUR);
    }

    #[test]
    fn default_league_prefers_busiest_softcore_trade_league() {
        let counts: HashMap<String, i64> = [
            ("Standard", 900),
            ("HC Conquerors of Wraeclast", 800),
            ("Conquerors of Wraeclast", 700),
            ("Early Access", 950),
        ]
        .into_iter()
        .map(|(n, c)| (n.to_string(), c))
        .collect();
        assert_eq!(default_league(&counts).as_deref(), Some("Conquerors of Wraeclast"));
    }
}
