//! SQLite storage. One `bar` table holds both hourly (span 3600) and rolled-up daily
//! (span 86400) aggregates per league and market pair. Pairs are normalized so a < b by
//! item id, and rates are always "B per A".

use std::collections::HashMap;
use std::path::Path;
use std::time::Duration;

use anyhow::Result;
use rusqlite::{backup::Backup, params, Connection, OpenFlags, OptionalExtension};
use serde::Serialize;

pub const HOUR: i64 = 3600;
pub const DAY: i64 = 86_400;

/// Version of the table layout, stamped into exports. Bump it whenever SCHEMA or the meaning
/// of a stored value changes, so older exports are refused rather than misread.
pub const DB_FORMAT: i64 = 1;

const SCHEMA: &str = "
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
CREATE TABLE IF NOT EXISTS item (id INTEGER PRIMARY KEY, meta TEXT NOT NULL UNIQUE);
CREATE TABLE IF NOT EXISTS league (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE,
  tracked INTEGER NOT NULL DEFAULT 0, first_ts INTEGER, markets INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS fetched (league INTEGER NOT NULL, ts INTEGER NOT NULL, PRIMARY KEY (league, ts)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS bar (
  league INTEGER NOT NULL, ts INTEGER NOT NULL, a INTEGER NOT NULL, b INTEGER NOT NULL, span INTEGER NOT NULL,
  vol_a INTEGER NOT NULL, vol_b INTEGER NOT NULL, lo REAL NOT NULL, hi REAL NOT NULL, sum_ln REAL NOT NULL,
  hours INTEGER NOT NULL, sum_ln2 REAL NOT NULL, stock_a INTEGER NOT NULL, stock_b INTEGER NOT NULL,
  PRIMARY KEY (league, ts, a, b, span)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS setting (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS holding (meta TEXT PRIMARY KEY, qty REAL NOT NULL);
";

/// One aggregate row for a pair over some span of time. The price is the VWAP
/// (vol_b / vol_a, exact and additive); lo/hi are the min/max hourly VWAP; sum_ln and
/// sum_ln2 accumulate ln(hourly VWAP) so the UI can get the hour-to-hour price spread.
/// GGG's raw lowest/highest ratios are single extreme fills full of fat-finger outliers,
/// so they're deliberately not stored.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Bar {
    pub vol_a: i64,
    pub vol_b: i64,
    pub lo: f64,
    pub hi: f64,
    pub sum_ln: f64,
    pub hours: i64,
    pub sum_ln2: f64,
    pub stock_a: i64,
    pub stock_b: i64,
}

impl Bar {
    /// Builds an hourly bar from traded volumes. None unless both sides traded.
    pub fn hourly(vol_a: i64, vol_b: i64, stock_a: i64, stock_b: i64) -> Option<Self> {
        if vol_a <= 0 || vol_b <= 0 {
            return None;
        }
        let vwap = vol_b as f64 / vol_a as f64;
        let ln = vwap.ln();
        Some(Bar { vol_a, vol_b, lo: vwap, hi: vwap, sum_ln: ln, hours: 1, sum_ln2: ln * ln, stock_a, stock_b })
    }

    /// Volume-weighted average rate, B per A.
    #[cfg(test)]
    pub fn vwap(&self) -> f64 {
        self.vol_b as f64 / self.vol_a as f64
    }

    /// Geometric mean of the hourly VWAPs: every hour counts once, however much traded in
    /// it, so a single fat-finger hour can't drag the price the way pooled volume would.
    pub fn mean(&self) -> f64 {
        (self.sum_ln / self.hours.max(1) as f64).exp()
    }

    /// The same market seen from the other side (A per B).
    pub fn inverted(&self) -> Self {
        Bar {
            vol_a: self.vol_b,
            vol_b: self.vol_a,
            lo: 1.0 / self.hi,
            hi: 1.0 / self.lo,
            sum_ln: -self.sum_ln,
            stock_a: self.stock_b,
            stock_b: self.stock_a,
            ..*self
        }
    }
}

/// Folds bars into one: volumes and log sums add, the hourly VWAP range widens.
#[derive(Default)]
pub struct Agg(Option<Bar>);

impl Agg {
    pub fn add(&mut self, b: &Bar) {
        self.0 = Some(match self.0 {
            None => *b,
            Some(x) => Bar {
                vol_a: x.vol_a + b.vol_a,
                vol_b: x.vol_b + b.vol_b,
                lo: x.lo.min(b.lo),
                hi: x.hi.max(b.hi),
                sum_ln: x.sum_ln + b.sum_ln,
                hours: x.hours + b.hours,
                sum_ln2: x.sum_ln2 + b.sum_ln2,
                stock_a: x.stock_a.max(b.stock_a),
                stock_b: x.stock_b.max(b.stock_b),
            },
        });
    }

    pub fn finish(&self) -> Bar {
        self.0.expect("finish on empty Agg")
    }
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct LeagueInfo {
    pub name: String,
    pub tracked: bool,
    pub first_ts: Option<i64>,
    pub markets: i64,
    pub hours_fetched: i64,
    pub last_ts: Option<i64>,
}

/// Pair row sent to the UI:
/// [a, b, volA, volB, lo, hi, median, hours, robustSigma, stockA, stockB, crossings].
pub type PairRow = (i64, i64, i64, i64, f64, f64, f64, i64, f64, i64, i64, i64);

/// Robust price stats for one pair's sequence of hourly (or daily) log prices.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Robust {
    /// Median price: a one-off dip or spike doesn't move it.
    pub median: f64,
    /// 1.4826 x median absolute deviation of ln(price): a std-dev estimate that ignores outliers.
    pub sigma: f64,
    /// How many times the price crossed its median: real oscillation, not a single blip.
    pub crossings: i64,
}

pub fn robust(lns_in_time_order: &[f64]) -> Robust {
    let mut sorted = lns_in_time_order.to_vec();
    sorted.sort_by(|a, b| a.total_cmp(b));
    let med = median_sorted(&sorted);
    let mut dev: Vec<f64> = sorted.iter().map(|x| (x - med).abs()).collect();
    dev.sort_by(|a, b| a.total_cmp(b));
    let mut crossings = 0;
    let mut last = 0.0f64;
    for x in lns_in_time_order {
        let side = (x - med).signum() * ((x - med).abs() > 1e-12) as i64 as f64;
        if side != 0.0 {
            if last != 0.0 && side != last {
                crossings += 1;
            }
            last = side;
        }
    }
    Robust { median: med.exp(), sigma: 1.4826 * median_sorted(&dev), crossings }
}

fn median_sorted(xs: &[f64]) -> f64 {
    let n = xs.len();
    if n == 0 {
        return 0.0;
    }
    if n % 2 == 1 {
        xs[n / 2]
    } else {
        (xs[n / 2 - 1] + xs[n / 2]) / 2.0
    }
}
/// Series row: [bucketTs, a, b, volA, volB, lo, hi, mean].
pub type SeriesRow = (i64, i64, i64, i64, i64, f64, f64, f64);

pub struct Db {
    conn: Connection,
    item_ids: HashMap<String, i64>,
}

impl Db {
    pub fn open(path: &Path) -> Result<Self> {
        let conn = Connection::open(path)?;
        conn.execute_batch(SCHEMA)?;
        let mut db = Db { conn, item_ids: HashMap::new() };
        db.load_items()?;
        Ok(db)
    }

    #[cfg(test)]
    pub fn open_in_memory() -> Result<Self> {
        let conn = Connection::open_in_memory()?;
        conn.execute_batch(SCHEMA)?;
        Ok(Db { conn, item_ids: HashMap::new() })
    }

    fn load_items(&mut self) -> Result<()> {
        let mut stmt = self.conn.prepare("SELECT id, meta FROM item")?;
        let rows = stmt.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))?;
        for row in rows {
            let (id, meta) = row?;
            self.item_ids.insert(meta, id);
        }
        Ok(())
    }

    /// Writes a compact copy of the whole database to `path`.
    pub fn copy_to(&self, path: &Path) -> Result<()> {
        self.conn.execute("VACUUM INTO ?1", [path.to_string_lossy()])?;
        Ok(())
    }

    /// Overwrites the whole database with the one at `src`. It's one transaction: on
    /// failure the current data is left as it was.
    pub fn restore(&mut self, src: &Path) -> Result<()> {
        // Read-only, so a file that has vanished is an error rather than a new empty database
        // copied over ours.
        let from = Connection::open_with_flags(src, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
        Backup::new(&from, &mut self.conn)?.run_to_completion(1000, Duration::from_millis(50), None)?;
        // The cached ids belong to the old contents, even if a step below fails.
        self.item_ids.clear();
        self.conn.execute_batch("DROP TABLE IF EXISTS export_info")?;
        self.conn.execute_batch(SCHEMA)?;
        self.load_items()
    }

    /// Local time, for file names that sort by age.
    pub fn timestamp(&self) -> Result<String> {
        Ok(self.conn.query_row("SELECT strftime('%Y-%m-%d_%H-%M-%f', 'now', 'localtime')", [], |r| r.get(0))?)
    }

    pub fn item_id(&mut self, meta: &str) -> Result<i64> {
        if let Some(id) = self.item_ids.get(meta) {
            return Ok(*id);
        }
        self.conn.execute("INSERT INTO item (meta) VALUES (?1)", [meta])?;
        let id = self.conn.last_insert_rowid();
        self.item_ids.insert(meta.to_string(), id);
        Ok(id)
    }

    pub fn items(&self) -> HashMap<i64, String> {
        self.item_ids.iter().map(|(m, id)| (*id, m.clone())).collect()
    }

    // ---- leagues ----

    pub fn upsert_league(&self, name: &str, markets: i64) -> Result<i64> {
        self.conn.execute(
            "INSERT INTO league (name, markets) VALUES (?1, ?2)
             ON CONFLICT(name) DO UPDATE SET markets = excluded.markets",
            params![name, markets],
        )?;
        Ok(self.conn.query_row("SELECT id FROM league WHERE name = ?1", [name], |r| r.get(0))?)
    }

    pub fn league_id(&self, name: &str) -> Result<Option<i64>> {
        Ok(self.conn.query_row("SELECT id FROM league WHERE name = ?1", [name], |r| r.get(0)).optional()?)
    }

    pub fn set_tracked(&self, name: &str, tracked: bool) -> Result<()> {
        self.conn.execute("UPDATE league SET tracked = ?2 WHERE name = ?1", params![name, tracked])?;
        Ok(())
    }

    pub fn set_first_ts(&self, league: i64, ts: i64) -> Result<()> {
        self.conn.execute("UPDATE league SET first_ts = ?2 WHERE id = ?1", params![league, ts])?;
        Ok(())
    }

    /// Tracked leagues as (id, name, first_ts).
    pub fn tracked(&self) -> Result<Vec<(i64, String, Option<i64>)>> {
        let mut stmt = self.conn.prepare("SELECT id, name, first_ts FROM league WHERE tracked = 1")?;
        let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    pub fn leagues(&self) -> Result<Vec<LeagueInfo>> {
        let mut stmt = self.conn.prepare(
            "SELECT l.name, l.tracked, l.first_ts, l.markets,
                    (SELECT COUNT(*) FROM fetched f WHERE f.league = l.id),
                    (SELECT MAX(ts) FROM fetched f WHERE f.league = l.id)
             FROM league l ORDER BY l.tracked DESC, l.markets DESC",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok(LeagueInfo {
                name: r.get(0)?,
                tracked: r.get(1)?,
                first_ts: r.get(2)?,
                markets: r.get(3)?,
                hours_fetched: r.get(4)?,
                last_ts: r.get(5)?,
            })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    // ---- fetched hours ----

    pub fn fetched_hours(&self, league: i64) -> Result<std::collections::HashSet<i64>> {
        let mut stmt = self.conn.prepare("SELECT ts FROM fetched WHERE league = ?1")?;
        let rows = stmt.query_map([league], |r| r.get(0))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Writes one fetched hour for a league in a single transaction.
    pub fn insert_hour(&mut self, league: i64, ts: i64, bars: &[(String, String, Bar)]) -> Result<()> {
        let mut normalized = Vec::with_capacity(bars.len());
        for (ma, mb, bar) in bars {
            let (a, b) = (self.item_id(ma)?, self.item_id(mb)?);
            normalized.push(if a < b { (a, b, *bar) } else { (b, a, bar.inverted()) });
        }
        let tx = self.conn.transaction()?;
        {
            let mut stmt = tx.prepare_cached(
                "INSERT OR REPLACE INTO bar VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
            )?;
            for (a, b, x) in normalized {
                stmt.execute(params![
                    league, ts, a, b, HOUR, x.vol_a, x.vol_b, x.lo, x.hi, x.sum_ln, x.hours, x.sum_ln2, x.stock_a,
                    x.stock_b
                ])?;
            }
            tx.execute("INSERT OR IGNORE INTO fetched VALUES (?1, ?2)", params![league, ts])?;
        }
        tx.commit()?;
        Ok(())
    }

    // ---- rollup ----

    /// Folds hourly bars older than `cutoff` (and any existing daily bar for the same day)
    /// into one daily bar per pair, then deletes the hourly rows. Returns rows removed.
    pub fn rollup(&mut self, cutoff: i64) -> Result<usize> {
        let cutoff = cutoff - cutoff.rem_euclid(DAY);
        let tx = self.conn.transaction()?;
        let mut groups: HashMap<(i64, i64, i64, i64), Agg> = HashMap::new();
        {
            let mut stmt = tx.prepare(
                "SELECT league, ts, a, b, vol_a, vol_b, lo, hi, sum_ln, hours, sum_ln2, stock_a, stock_b FROM bar
                 WHERE ts < ?1 AND (span = ?2 OR (span = ?3 AND (league, ts) IN
                   (SELECT DISTINCT league, ts - (ts % ?3) FROM bar WHERE span = ?2 AND ts < ?1)))",
            )?;
            let mut rows = stmt.query(params![cutoff, HOUR, DAY])?;
            while let Some(r) = rows.next()? {
                let ts: i64 = r.get(1)?;
                let key = (r.get(0)?, ts - ts.rem_euclid(DAY), r.get(2)?, r.get(3)?);
                groups.entry(key).or_default().add(&read_bar(r, 4)?);
            }
        }
        let removed = tx.execute("DELETE FROM bar WHERE span = ?1 AND ts < ?2", params![HOUR, cutoff])?;
        {
            let mut stmt = tx.prepare_cached(
                "INSERT OR REPLACE INTO bar VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
            )?;
            for ((league, day, a, b), agg) in &groups {
                let x = agg.finish();
                stmt.execute(params![
                    league, day, a, b, DAY, x.vol_a, x.vol_b, x.lo, x.hi, x.sum_ln, x.hours, x.sum_ln2, x.stock_a,
                    x.stock_b
                ])?;
            }
        }
        tx.commit()?;
        Ok(removed)
    }

    // ---- queries ----

    /// Every pair aggregated over [from, to), priced by its median bar so one-off dips
    /// and spikes don't create fake leads.
    pub fn window(&self, league: i64, from: i64, to: i64) -> Result<Vec<PairRow>> {
        let mut groups: HashMap<(i64, i64), (Agg, Vec<f64>)> = HashMap::new();
        let mut stmt = self.conn.prepare_cached(
            "SELECT a, b, vol_a, vol_b, lo, hi, sum_ln, hours, sum_ln2, stock_a, stock_b FROM bar
             WHERE league = ?1 AND ts >= ?2 AND ts < ?3 ORDER BY ts",
        )?;
        let mut rows = stmt.query(params![league, from, to])?;
        while let Some(r) = rows.next()? {
            let bar = read_bar(r, 2)?;
            let g = groups.entry((r.get(0)?, r.get(1)?)).or_default();
            g.0.add(&bar);
            // One point per bar: an hour, or a rolled-up day at its mean.
            g.1.push(bar.sum_ln / bar.hours.max(1) as f64);
        }
        Ok(groups
            .into_iter()
            .map(|((a, b), (agg, lns))| {
                let x = agg.finish();
                let r = robust(&lns);
                (a, b, x.vol_a, x.vol_b, x.lo, x.hi, r.median, x.hours, r.sigma, x.stock_a, x.stock_b, r.crossings)
            })
            .collect())
    }

    /// The given pairs bucketed over [from, to).
    pub fn series(&self, league: i64, from: i64, to: i64, bucket: i64, pairs: &[(i64, i64)]) -> Result<Vec<SeriesRow>> {
        let bucket = bucket.max(HOUR);
        let mut groups: HashMap<(i64, i64, i64), Agg> = HashMap::new();
        let mut stmt = self.conn.prepare_cached(
            "SELECT ts, vol_a, vol_b, lo, hi, sum_ln, hours, sum_ln2, stock_a, stock_b FROM bar
             WHERE league = ?1 AND a = ?2 AND b = ?3 AND ts >= ?4 AND ts < ?5",
        )?;
        for &(a, b) in pairs {
            let mut rows = stmt.query(params![league, a, b, from, to])?;
            while let Some(r) = rows.next()? {
                let ts: i64 = r.get(0)?;
                let bucket_ts = from + (ts - from).div_euclid(bucket) * bucket;
                groups.entry((bucket_ts, a, b)).or_default().add(&read_bar(r, 1)?);
            }
        }
        let mut out: Vec<SeriesRow> = groups
            .into_iter()
            .map(|((t, a, b), agg)| {
                let x = agg.finish();
                (t, a, b, x.vol_a, x.vol_b, x.lo, x.hi, x.mean())
            })
            .collect();
        out.sort_by_key(|r| r.0);
        Ok(out)
    }

    // ---- settings & holdings ----

    pub fn settings(&self) -> Result<HashMap<String, String>> {
        let mut stmt = self.conn.prepare("SELECT key, value FROM setting")?;
        let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    pub fn set_setting(&self, key: &str, value: &str) -> Result<()> {
        self.conn.execute("INSERT OR REPLACE INTO setting VALUES (?1, ?2)", params![key, value])?;
        Ok(())
    }

    pub fn holdings(&self) -> Result<HashMap<String, f64>> {
        let mut stmt = self.conn.prepare("SELECT meta, qty FROM holding")?;
        let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    pub fn set_holding(&self, meta: &str, qty: f64) -> Result<()> {
        if qty > 0.0 {
            self.conn.execute("INSERT OR REPLACE INTO holding VALUES (?1, ?2)", params![meta, qty])?;
        } else {
            self.conn.execute("DELETE FROM holding WHERE meta = ?1", [meta])?;
        }
        Ok(())
    }
}

fn read_bar(r: &rusqlite::Row, at: usize) -> rusqlite::Result<Bar> {
    Ok(Bar {
        vol_a: r.get(at)?,
        vol_b: r.get(at + 1)?,
        lo: r.get(at + 2)?,
        hi: r.get(at + 3)?,
        sum_ln: r.get(at + 4)?,
        hours: r.get(at + 5)?,
        sum_ln2: r.get(at + 6)?,
        stock_a: r.get(at + 7)?,
        stock_b: r.get(at + 8)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn bar(vol_a: i64, vol_b: i64) -> Bar {
        Bar::hourly(vol_a, vol_b, 10, 10).unwrap()
    }

    #[test]
    fn insert_normalizes_pair_order_and_inverts_rates() {
        let mut db = Db::open_in_memory().unwrap();
        let l = db.upsert_league("L", 1).unwrap();
        db.item_id("X").unwrap(); // X gets id 1, so Y > X
        db.insert_hour(l, 0, &[("Y".into(), "X".into(), bar(10, 40))]).unwrap();
        let rows = db.window(l, 0, HOUR).unwrap();
        assert_eq!(rows.len(), 1);
        let r = rows[0];
        assert_eq!((r.0, r.1, r.2, r.3), (1, 2, 40, 10));
        assert!((r.6 - 0.25).abs() < 1e-12);
    }

    #[test]
    fn window_price_is_mean_of_hours_and_sigma_tracks_hourly_swings() {
        let mut db = Db::open_in_memory().unwrap();
        let l = db.upsert_league("L", 1).unwrap();
        db.insert_hour(l, 0, &[("A".into(), "B".into(), bar(100, 100))]).unwrap();
        db.insert_hour(l, HOUR, &[("A".into(), "B".into(), bar(100, 400))]).unwrap();
        let r = db.window(l, 0, 2 * HOUR).unwrap()[0];
        assert!((r.6 - 2.0).abs() < 1e-12); // median of 1 and 4 (in log space), not pooled 500 / 200
        assert!((r.4 - 1.0).abs() < 1e-12 && (r.5 - 4.0).abs() < 1e-12);
        assert_eq!(r.11, 1);
    }

    #[test]
    fn robust_stats_ignore_a_one_off_dip_but_count_real_oscillation() {
        let steady: Vec<f64> = [10.0, 10.0, 10.0, 1.0, 10.0, 10.0, 10.0].iter().map(|x: &f64| x.ln()).collect();
        let r = robust(&steady);
        assert!((r.median - 10.0).abs() < 1e-9);
        assert!(r.sigma < 1e-9);
        let swing: Vec<f64> = [9.0, 11.0, 9.0, 11.0, 9.0, 11.0].iter().map(|x: &f64| x.ln()).collect();
        let r = robust(&swing);
        assert_eq!(r.crossings, 5);
        assert!(r.sigma > 0.05);
    }

    #[test]
    fn rollup_merges_old_hours_into_daily_and_keeps_window_totals() {
        let mut db = Db::open_in_memory().unwrap();
        let l = db.upsert_league("L", 1).unwrap();
        for h in 0..30 {
            db.insert_hour(l, h * HOUR, &[("A".into(), "B".into(), bar(10, 10 + h))]).unwrap();
        }
        let before = db.window(l, 0, 30 * HOUR).unwrap()[0];
        let removed = db.rollup(DAY + 5 * HOUR).unwrap();
        assert_eq!(removed, 24);
        let after = db.window(l, 0, 30 * HOUR).unwrap()[0];
        assert_eq!((before.2, before.3, before.7), (after.2, after.3, after.7));
        assert!((before.5 - after.5).abs() < 1e-12);

        // A late hourly bar for the rolled-up day merges into the existing daily row.
        db.insert_hour(l, 3 * HOUR, &[("A".into(), "B".into(), bar(10, 100))]).unwrap();
        db.rollup(DAY).unwrap();
        let merged = db.window(l, 0, DAY).unwrap()[0];
        assert_eq!(merged.7, 25);
        assert!((merged.5 - 10.0).abs() < 1e-12);
    }
}
