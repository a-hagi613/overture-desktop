//! Thin passthrough: `docs/SPEC.md` §4.1 keeps every shell module in `lib.rs`, so `main` only starts it.
//!
//! The Windows subsystem attribute hides the console window in release builds; the shell writes diagnostics to
//! stderr, which Tauri captures for a bundled app.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    overture_lib::run();
}
