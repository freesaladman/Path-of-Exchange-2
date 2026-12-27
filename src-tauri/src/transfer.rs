//! Export and import of the whole database, for moving data between machines.
//!
//! An export is a compact copy of the database plus an `export_info` table saying which app
//! wrote it and in which `DB_FORMAT`. Import only takes such files, backs the current data
//! up first, then overwrites it.

use std::path::{Path, PathBuf};

use anyhow::{bail, Context, Result};
use rusqlite::{Connection, OpenFlags};
use serde::Serialize;

use crate::db::{Db, DB_FORMAT};

pub const BACKUPS_KEPT: usize = 3;
const BACKUP_PREFIX: &str = "backup-";
const NOT_AN_EXPORT: &str = "This file isn't a Path of Exchange 2 export.";

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ExportInfo {
    pub app_version: String,
    pub exported_at: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    pub database_bytes: u64,
    pub backup_bytes: u64,
    pub backup_count: usize,
    pub backup_dir: String,
    pub backups_kept: usize,
}

pub fn backup_dir(db_path: &Path) -> PathBuf {
    db_path.parent().unwrap_or(Path::new(".")).join("backups")
}

/// `path` plus a suffix on the file name, e.g. SQLite's "-wal" side file.
fn suffixed(path: &Path, suffix: &str) -> PathBuf {
    let mut s = path.as_os_str().to_owned();
    s.push(suffix);
    PathBuf::from(s)
}

/// Whether both paths name the same existing file.
fn same_file(a: &Path, b: &Path) -> bool {
    matches!((a.canonicalize(), b.canonicalize()), (Ok(a), Ok(b)) if a == b)
}

/// Writes a stamped copy of the database at `db_path` to `dest`, replacing any file there.
/// Uses its own connection, so the app keeps running meanwhile.
pub fn export(db_path: &Path, dest: &Path, app_version: &str) -> Result<()> {
    if ["", "-wal", "-shm"].iter().any(|s| same_file(dest, &suffixed(db_path, s))) {
        bail!("That's the database the app is using. Pick another file.");
    }
    // Build it beside the destination, so a failure never leaves a half-written file there.
    let part = suffixed(dest, ".part");
    let _ = std::fs::remove_file(&part);
    let written = write_copy(db_path, &part, app_version)
        .and_then(|()| std::fs::rename(&part, dest).with_context(|| format!("writing {}", dest.display())));
    if written.is_err() {
        let _ = std::fs::remove_file(&part);
    }
    written
}

fn write_copy(db_path: &Path, to: &Path, app_version: &str) -> Result<()> {
    Connection::open(db_path)?.execute("VACUUM INTO ?1", [to.to_string_lossy()])?;
    let copy = Connection::open(to)?;
    // The live database may itself be an export ("Move..." pointed at one), stamp and all.
    copy.execute_batch("DROP TABLE IF EXISTS export_info; CREATE TABLE export_info (app_version TEXT NOT NULL, format INTEGER NOT NULL, exported_at INTEGER NOT NULL)")?;
    copy.execute(
        "INSERT INTO export_info VALUES (?1, ?2, CAST(strftime('%s', 'now') AS INTEGER))",
        rusqlite::params![app_version, DB_FORMAT],
    )?;
    Ok(())
}

/// Checks that `path` is an intact export this version can read.
pub fn inspect(path: &Path) -> Result<ExportInfo> {
    let conn = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY).context(NOT_AN_EXPORT)?;
    let (info, format) = conn
        .query_row("SELECT app_version, format, exported_at FROM export_info", [], |r| {
            Ok((ExportInfo { app_version: r.get(0)?, exported_at: r.get(2)? }, r.get::<_, i64>(1)?))
        })
        .context(NOT_AN_EXPORT)?;
    if format != DB_FORMAT {
        bail!(
            "This file was exported by app version {} (data format {format}); this app reads format {DB_FORMAT}. Update both machines to the same version and export again.",
            info.app_version
        );
    }
    let check: String = conn.query_row("PRAGMA quick_check", [], |r| r.get(0)).context("The file is damaged.")?;
    if check != "ok" {
        bail!("The file is damaged: {check}");
    }
    for table in ["item", "league", "fetched", "bar", "setting", "holding"] {
        conn.prepare(&format!("SELECT 1 FROM {table}")).context(NOT_AN_EXPORT)?;
    }
    Ok(info)
}

/// Replaces everything in `db` with the contents of the export at `src`, after saving the
/// current data to the backups folder.
pub fn import(db: &mut Db, db_path: &Path, src: &Path, app_version: &str) -> Result<()> {
    if same_file(src, db_path) {
        bail!("That's the database the app is using.");
    }
    inspect(src)?;
    let dir = backup_dir(db_path);
    std::fs::create_dir_all(&dir)?;
    let stamp = db.timestamp()?;
    let backup = dir.join(format!("{BACKUP_PREFIX}{stamp}.sqlite"));
    export(db_path, &backup, app_version).context("Couldn't back up the current data, so nothing was imported")?;
    db.restore(src)?;
    // Only now: `src` may itself be the oldest backup.
    prune(&dir, &backup);
    Ok(())
}

/// Backup files, oldest first (the names sort by time).
fn backups(dir: &Path) -> Vec<PathBuf> {
    let mut files: Vec<PathBuf> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .filter(|p| {
            p.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.starts_with(BACKUP_PREFIX) && n.ends_with(".sqlite"))
        })
        .collect();
    files.sort();
    files
}

/// Keeps `newest` and the latest others. Names are local time, which can step backwards, so
/// the one just written is never judged by its name.
fn prune(dir: &Path, newest: &Path) {
    let mut files = backups(dir);
    files.retain(|f| f != newest);
    for old in &files[..files.len().saturating_sub(BACKUPS_KEPT - 1)] {
        let _ = std::fs::remove_file(old);
    }
}

fn size(path: &Path) -> u64 {
    std::fs::metadata(path).map(|m| m.len()).unwrap_or(0)
}

pub fn usage(db_path: &Path) -> Usage {
    let dir = backup_dir(db_path);
    let files = backups(&dir);
    Usage {
        database_bytes: ["", "-wal", "-shm"].iter().map(|s| size(&suffixed(db_path, s))).sum(),
        backup_bytes: files.iter().map(|p| size(p)).sum(),
        backup_count: files.len(),
        backup_dir: dir.display().to_string(),
        backups_kept: BACKUPS_KEPT,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{Bar, HOUR};

    fn scratch(name: &str) -> PathBuf {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("target").join(format!("poex-transfer-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn seeded(path: &Path, meta: &str, qty: f64) -> Db {
        let mut db = Db::open(path).unwrap();
        let l = db.upsert_league("L", 1).unwrap();
        db.insert_hour(l, 0, &[(meta.into(), "B".into(), Bar::hourly(1, 2, 0, 0).unwrap())]).unwrap();
        db.set_holding(meta, qty).unwrap();
        db
    }

    #[test]
    fn import_replaces_everything_and_backs_up_what_was_there() {
        let tmp = scratch("roundtrip");
        let (there, here, file) = (tmp.join("there.sqlite"), tmp.join("here.sqlite"), tmp.join("export.sqlite"));
        drop(seeded(&there, "THEIRS", 5.0));
        export(&there, &file, "1.2.3").unwrap();
        assert_eq!(inspect(&file).unwrap().app_version, "1.2.3");

        let mut db = seeded(&here, "MINE", 9.0);
        db.set_setting("ui", "old").unwrap();
        import(&mut db, &here, &file, "1.2.3").unwrap();
        assert_eq!(db.holdings().unwrap().into_keys().collect::<Vec<_>>(), ["THEIRS"]);
        assert!(db.settings().unwrap().is_empty());
        assert!(db.items().values().any(|m| m == "THEIRS") && !db.items().values().any(|m| m == "MINE"));
        let l = db.league_id("L").unwrap().unwrap();
        assert_eq!(db.window(l, 0, HOUR).unwrap().len(), 1);

        // An export used directly as the database can still be exported.
        let (used, again) = (tmp.join("used.sqlite"), tmp.join("again.sqlite"));
        std::fs::copy(&file, &used).unwrap();
        drop(Db::open(&used).unwrap());
        export(&used, &again, "1.2.4").unwrap();
        assert_eq!(inspect(&again).unwrap().app_version, "1.2.4");

        // The backup is itself an export, so it can be imported to undo.
        let backup = backups(&backup_dir(&here)).pop().unwrap();
        import(&mut db, &here, &backup, "1.2.3").unwrap();
        assert!(db.holdings().unwrap().contains_key("MINE"));
        assert_eq!(usage(&here).backup_count, 2);
        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn rejects_other_files_and_other_formats_without_touching_data() {
        let tmp = scratch("reject");
        let (here, file) = (tmp.join("here.sqlite"), tmp.join("other.sqlite"));
        let mut db = seeded(&here, "MINE", 1.0);

        // A raw database copy has no stamp.
        db.copy_to(&file).unwrap();
        assert!(import(&mut db, &here, &file, "1").is_err());
        std::fs::write(&file, "not a database, just some text").unwrap();
        assert!(import(&mut db, &here, &file, "1").is_err());

        export(&here, &file, "9.9.9").unwrap();
        Connection::open(&file).unwrap().execute("UPDATE export_info SET format = format + 1", []).unwrap();
        assert!(inspect(&file).unwrap_err().to_string().contains("9.9.9"));
        assert!(import(&mut db, &here, &file, "1").is_err());

        assert!(export(&here, &here, "1").is_err());
        assert!(db.holdings().unwrap().contains_key("MINE"));
        assert_eq!(usage(&here).backup_count, 0);
        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn prune_keeps_the_newest_backups() {
        let tmp = scratch("prune");
        for i in 0..5 {
            std::fs::write(tmp.join(format!("{BACKUP_PREFIX}{i}.sqlite")), "x").unwrap();
        }
        std::fs::write(tmp.join("mine.sqlite"), "x").unwrap();
        // The one just written survives even though its name sorts oldest.
        let file = |i| tmp.join(format!("{BACKUP_PREFIX}{i}.sqlite"));
        prune(&tmp, &file(0));
        assert_eq!(backups(&tmp), [file(0), file(3), file(4)]);
        assert!(tmp.join("mine.sqlite").exists());
        let _ = std::fs::remove_dir_all(&tmp);
    }
}
