//! Shell-owned settings (`docs/SPEC.md` §4.1).
//!
//! Autostart and keep-awake belong to the shell, not the engine, so they live in a small JSON file in the app data
//! directory. The engine runs as the same user and may rewrite it; the shell reads it on launch and when the
//! keep-awake monitor re-evaluates.

use std::fs;
use std::path::PathBuf;

use serde::{Deserialize, Serialize};
use tauri::Manager;

/// Settings only the shell acts on. Defaults come from `docs/SPEC.md` §4.1: keep-awake on, autostart off.
#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct DesktopSettings {
    pub keep_awake: bool,
    pub start_at_login: bool,
}

impl Default for DesktopSettings {
    fn default() -> Self {
        Self {
            keep_awake: true,
            start_at_login: false,
        }
    }
}

/// The settings file path, when the app data directory resolves.
pub fn path(app: &tauri::AppHandle) -> Option<PathBuf> {
    app.path().app_data_dir().ok().map(|directory| directory.join("desktop.json"))
}

/// Reads the settings file, falling back to the documented defaults.
pub fn load(app: &tauri::AppHandle) -> DesktopSettings {
    let Some(path) = path(app) else {
        return DesktopSettings::default();
    };

    let Ok(text) = fs::read_to_string(path) else {
        return DesktopSettings::default();
    };

    serde_json::from_str(&text).unwrap_or_default()
}

/// Enables or disables start at login. A failure is reported, never fatal: the app still runs.
pub fn apply_autostart(app: &tauri::AppHandle, enabled: bool) {
    use tauri_plugin_autostart::ManagerExt;

    let manager = app.autolaunch();
    let result = if enabled {
        manager.enable()
    } else {
        manager.disable()
    };

    if let Err(error) = result {
        eprintln!("overture: could not set start at login: {error}");
    }
}
