mod api;
mod clipboard;
mod db;
mod storage;
mod sync;
mod transfer;

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::AtomicU64;
use std::sync::{Arc, Mutex};

use serde::Serialize;
use tauri::{AppHandle, Manager, State};
use tokio::sync::Notify;

use db::{Db, LeagueInfo, PairRow, SeriesRow};
use sync::{Shared, SyncStatus};

type Res<T> = Result<T, String>;

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

struct AppState {
    shared: Arc<Shared>,
    location: Mutex<storage::Location>,
    config_dir: PathBuf,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Status {
    db_path: String,
    data_dir: String,
    needs_setup: bool,
    clipboard_watch_supported: bool,
    db_from_env: bool,
    sync: SyncStatus,
    leagues: Vec<LeagueInfo>,
}

#[derive(Serialize)]
struct Window {
    items: HashMap<i64, String>,
    rows: Vec<PairRow>,
}

fn league_id(db: &Db, name: &str) -> Res<i64> {
    db.league_id(name).map_err(err)?.ok_or_else(|| format!("unknown league {name}"))
}

#[tauri::command]
fn status(state: State<AppState>) -> Res<Status> {
    let leagues = state.shared.db.lock().unwrap().leagues().map_err(err)?;
    let loc = state.location.lock().unwrap().clone();
    Ok(Status {
        db_path: loc.db_path.display().to_string(),
        data_dir: loc.db_path.parent().map(|p| p.display().to_string()).unwrap_or_default(),
        needs_setup: loc.needs_setup,
        clipboard_watch_supported: clipboard::SUPPORTED,
        db_from_env: loc.from_env,
        sync: state.shared.status.lock().unwrap().clone(),
        leagues,
    })
}

#[tauri::command]
fn set_tracked(state: State<AppState>, league: String, tracked: bool) -> Res<()> {
    state.shared.db.lock().unwrap().set_tracked(&league, tracked).map_err(err)?;
    state.shared.wake.notify_one();
    Ok(())
}

#[tauri::command]
fn sync_now(state: State<AppState>) {
    state.shared.wake.notify_one();
}

#[tauri::command]
fn window(state: State<AppState>, league: String, from: i64, to: i64) -> Res<Window> {
    let db = state.shared.db.lock().unwrap();
    let id = league_id(&db, &league)?;
    Ok(Window { rows: db.window(id, from, to).map_err(err)?, items: db.items() })
}

#[tauri::command]
fn series(
    state: State<AppState>,
    league: String,
    from: i64,
    to: i64,
    bucket: i64,
    pairs: Vec<(i64, i64)>,
) -> Res<Vec<SeriesRow>> {
    let db = state.shared.db.lock().unwrap();
    let id = league_id(&db, &league)?;
    db.series(id, from, to, bucket, &pairs).map_err(err)
}

#[tauri::command]
fn settings(state: State<AppState>) -> Res<HashMap<String, String>> {
    state.shared.db.lock().unwrap().settings().map_err(err)
}

#[tauri::command]
fn set_setting(state: State<AppState>, key: String, value: String) -> Res<()> {
    state.shared.db.lock().unwrap().set_setting(&key, &value).map_err(err)?;
    if key == "backfillDays" {
        state.shared.wake.notify_one();
    }
    Ok(())
}

#[tauri::command]
fn holdings(state: State<AppState>) -> Res<HashMap<String, f64>> {
    state.shared.db.lock().unwrap().holdings().map_err(err)
}

#[tauri::command]
fn set_holding(state: State<AppState>, meta: String, qty: f64) -> Res<()> {
    state.shared.db.lock().unwrap().set_holding(&meta, qty).map_err(err)
}

/// Moves (or points) the database to `dir` and remembers it for future launches and
/// installs. If `dir` already holds a database (e.g. after a reinstall), that one is used
/// as-is; otherwise the current one is copied there.
#[tauri::command]
fn set_data_dir(state: State<AppState>, dir: String) -> Res<String> {
    let dir = PathBuf::from(dir);
    let mut loc = state.location.lock().unwrap();
    if loc.from_env {
        return Err("The data location is fixed by the POEX_DB environment variable.".into());
    }
    std::fs::create_dir_all(&dir).map_err(err)?;
    let target = dir.join(storage::DB_FILE);
    if target != loc.db_path {
        let mut db = state.shared.db.lock().unwrap();
        if !target.exists() {
            db.copy_to(&target).map_err(err)?;
        }
        *db = Db::open(&target).map_err(err)?;
        state.shared.database_swapped();
    }
    storage::save(&state.config_dir, &dir).map_err(err)?;
    let old = std::mem::replace(&mut *loc, storage::Location { db_path: target.clone(), needs_setup: false, from_env: false });
    drop(loc);
    Ok(if old.db_path != target && old.db_path.exists() {
        format!("Now using {}. The old copy at {} was left in place; delete it if you don't need it.", target.display(), old.db_path.display())
    } else {
        format!("Now using {}.", target.display())
    })
}

// The transfer commands are async so a large database doesn't freeze the window.

#[tauri::command(async)]
fn export_db(app: AppHandle, state: State<AppState>, dest: String) -> Res<()> {
    let db_path = state.location.lock().unwrap().db_path.clone();
    transfer::export(&db_path, &PathBuf::from(dest), &app.package_info().version.to_string()).map_err(|e| format!("{e:#}"))
}

#[tauri::command(async)]
fn inspect_import(path: String) -> Res<transfer::ExportInfo> {
    transfer::inspect(&PathBuf::from(path)).map_err(|e| e.to_string())
}

#[tauri::command(async)]
fn import_db(app: AppHandle, state: State<AppState>, path: String) -> Res<()> {
    // Location first, then database: the same order as set_data_dir.
    let loc = state.location.lock().unwrap();
    let mut db = state.shared.db.lock().unwrap();
    let imported = transfer::import(&mut db, &loc.db_path, &PathBuf::from(path), &app.package_info().version.to_string());
    // Even after a failure, which may have come after the data was already replaced.
    state.shared.database_swapped();
    imported.map_err(|e| format!("{e:#}"))
}

#[tauri::command(async)]
fn storage_usage(state: State<AppState>) -> transfer::Usage {
    let db_path = state.location.lock().unwrap().db_path.clone();
    transfer::usage(&db_path)
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let config_dir = app.path().app_config_dir()?;
            let location = storage::resolve(&config_dir, &app.path().app_data_dir()?);
            if let Some(dir) = location.db_path.parent() {
                std::fs::create_dir_all(dir)?;
            }
            let shared = Arc::new(Shared {
                db: Mutex::new(Db::open(&location.db_path)?),
                status: Mutex::new(SyncStatus { phase: "starting".into(), ..Default::default() }),
                wake: Notify::new(),
                client: api::Client::new()?,
                generation: AtomicU64::new(0),
            });
            tauri::async_runtime::spawn(sync::run(shared.clone(), app.handle().clone()));
            let watch = clipboard::Watch::default();
            clipboard::spawn(app.handle().clone(), watch.0.clone());
            app.manage(watch);
            app.manage(AppState { shared, location: Mutex::new(location), config_dir });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            status, set_tracked, sync_now, window, series, settings, set_setting, holdings, set_holding, set_data_dir,
            export_db, inspect_import, import_db, storage_usage, clipboard::set_clipboard_watch
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
