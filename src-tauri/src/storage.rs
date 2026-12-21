//! Where the database lives. The user picks a folder on first launch; the choice is saved
//! to a small config file in the OS config dir (outside the app folder), so updates and
//! reinstalls keep using it. POEX_DB overrides everything.

use std::path::{Path, PathBuf};

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};

pub const DB_FILE: &str = "path-of-exchange-2.sqlite";
const CONFIG_FILE: &str = "config.json";

#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct Config {
    data_dir: Option<PathBuf>,
}

#[derive(Clone, Debug)]
pub struct Location {
    pub db_path: PathBuf,
    /// No folder chosen yet: the UI should ask (we start on the default meanwhile).
    pub needs_setup: bool,
    /// Set by POEX_DB; the folder can't be changed from the UI.
    pub from_env: bool,
}

/// Resolves the DB location: POEX_DB, then the saved folder, then `default_dir` (unconfirmed).
pub fn resolve(config_dir: &Path, default_dir: &Path) -> Location {
    if let Ok(p) = std::env::var("POEX_DB") {
        return Location { db_path: PathBuf::from(p), needs_setup: false, from_env: true };
    }
    match load(config_dir).data_dir {
        Some(dir) => Location { db_path: dir.join(DB_FILE), needs_setup: false, from_env: false },
        None => Location { db_path: default_dir.join(DB_FILE), needs_setup: true, from_env: false },
    }
}

/// Remembers `dir` as the data folder for this and all future installs.
pub fn save(config_dir: &Path, dir: &Path) -> Result<()> {
    std::fs::create_dir_all(config_dir)?;
    let cfg = Config { data_dir: Some(dir.to_path_buf()) };
    std::fs::write(config_dir.join(CONFIG_FILE), serde_json::to_vec_pretty(&cfg)?)
        .with_context(|| format!("writing config in {}", config_dir.display()))
}

fn load(config_dir: &Path) -> Config {
    std::fs::read(config_dir.join(CONFIG_FILE))
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saved_folder_is_used_and_unsaved_needs_setup() {
        let tmp = Path::new(env!("CARGO_MANIFEST_DIR")).join("target").join(format!("poex-cfg-test-{}", std::process::id()));
        let (cfg, def, chosen) = (tmp.join("cfg"), tmp.join("default"), tmp.join("chosen"));
        let first = resolve(&cfg, &def);
        assert!(first.needs_setup);
        assert_eq!(first.db_path, def.join(DB_FILE));
        save(&cfg, &chosen).unwrap();
        let after = resolve(&cfg, &def);
        assert!(!after.needs_setup);
        assert_eq!(after.db_path, chosen.join(DB_FILE));
        let _ = std::fs::remove_dir_all(&tmp);
    }
}
