mod api;
mod db;
mod sync;

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use serde::Serialize;
use tauri::{Manager, State};
use tokio::sync::Notify;

use db::{Db, LeagueInfo, PairRow, SeriesRow};
use sync::{Shared, SyncStatus};

const DB_FILE: &str = "path-of-exchange-2.sqlite";

type Res<T> = Result<T, String>;

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

struct AppState {
    shared: Arc<Shared>,
    db_path: PathBuf,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Status {
    db_path: String,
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
    Ok(Status {
        db_path: state.db_path.display().to_string(),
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

/// Portable DB location: beside the executable (beside the .app bundle on macOS).
/// Falls back to the OS app-data dir when that folder isn't writable (e.g. Program Files,
/// or a quarantined/translocated .app). POEX_DB overrides both.
fn db_path(app: &tauri::App) -> PathBuf {
    if let Ok(p) = std::env::var("POEX_DB") {
        return PathBuf::from(p);
    }
    let portable = std::env::current_exe().ok().and_then(|exe| {
        let mut dir = exe.parent()?.to_path_buf();
        if dir.ends_with("Contents/MacOS") {
            let bundle = dir.parent()?.parent()?;
            if bundle.extension().is_some_and(|e| e == "app") {
                dir = bundle.parent()?.to_path_buf();
            }
        }
        writable(&dir).then(|| dir.join(DB_FILE))
    });
    portable.unwrap_or_else(|| {
        let dir = app.path().app_data_dir().expect("no app data dir");
        let _ = std::fs::create_dir_all(&dir);
        dir.join(DB_FILE)
    })
}

fn writable(dir: &Path) -> bool {
    let probe = dir.join(".poex-write-test");
    let ok = std::fs::write(&probe, b"").is_ok();
    let _ = std::fs::remove_file(&probe);
    ok
}

pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let path = db_path(app);
            let shared = Arc::new(Shared {
                db: Mutex::new(Db::open(&path)?),
                status: Mutex::new(SyncStatus { phase: "starting".into(), ..Default::default() }),
                wake: Notify::new(),
                client: api::Client::new()?,
            });
            tauri::async_runtime::spawn(sync::run(shared.clone(), app.handle().clone()));
            app.manage(AppState { shared, db_path: path });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            status, set_tracked, sync_now, window, series, settings, set_setting, holdings, set_holding
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
