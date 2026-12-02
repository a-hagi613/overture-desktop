//! Overture's Tauri shell: window, tray, autostart, notifications, updater, keychain and the engine sidecar.
//!
//! `docs/SPEC.md` §4.1: no business logic lives here. The shell reads the database key from the OS keychain, spawns
//! the compiled Bun engine on an ephemeral loopback port, hands it a one-time token and the key over stdin, waits for
//! its health route, loads it in the window, and kills the whole process group on exit.

mod config;
mod engine;
mod keepawake;
mod keychain;
mod power;
mod process_group;
mod settings;
mod smoke;
mod tray;
mod window;

use std::path::PathBuf;
use std::sync::Mutex;

use tauri::Manager;

// A release build must never contain the agent-only MCP bridge (`docs/SPEC.md` §4.1). The build script checks the
// same invariant for the binary; this check covers the library target.
#[cfg(all(feature = "dev-mcp", not(debug_assertions)))]
compile_error!("the dev-mcp feature is debug-only and must never be enabled in a release build");

/// The label of the one shell window.
pub const SHELL_WINDOW_LABEL: &str = "main";

/// Command-line options the shell understands.
#[derive(Clone, Debug, Default)]
pub struct ShellOptions {
    /// When set, the app runs the packaged smoke check and writes its report here instead of only showing the UI.
    pub smoke_report: Option<PathBuf>,
}

impl ShellOptions {
    fn from_environment() -> Self {
        Self {
            smoke_report: smoke::report_path_from_arguments(),
        }
    }
}

/// Startup facts the smoke report needs after the window and tray are created.
#[derive(Default)]
pub struct ShellRuntime {
    pub tray_ok: Mutex<bool>,
}

/// Starts the desktop shell. `main.rs` is the only caller.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        // Single instance must be the first plugin (`docs/SPEC.md` §4.1): a second launch focuses the first window.
        .plugin(tauri_plugin_single_instance::init(
            |app, _arguments, _directory| {
                if let Some(window) = app.get_webview_window(SHELL_WINDOW_LABEL) {
                    let _ = window.show();
                    let _ = window.unminimize();
                    let _ = window.set_focus();
                }
            },
        ));

    #[cfg(feature = "dev-mcp")]
    let builder = builder.plugin(tauri_plugin_mcp_bridge::init_with_config(
        // Loopback only: the bridge is a debugging surface and must never listen on a network interface.
        tauri_plugin_mcp_bridge::Config::new("127.0.0.1"),
    ));

    let builder = builder
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--autostart"]),
        ))
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init());

    // In-app updates (the webview checks, downloads, then installs and relaunches on the person's Restart). Dev
    // builds never register them, so a debug shell cannot reach the release feed. The webview's capability grants
    // only the updater and process commands it uses.
    let builder = if cfg!(debug_assertions) {
        builder
    } else {
        builder
            .plugin(tauri_plugin_updater::Builder::new().build())
            .plugin(tauri_plugin_process::init())
    };

    let builder = builder
        .manage(ShellOptions::from_environment())
        .manage(ShellRuntime::default())
        .manage(engine::EngineState::default())
        .setup(|app| {
            let handle = app.handle().clone();
            let preferences = settings::load(&handle);

            settings::apply_autostart(&handle, preferences.start_at_login);

            let tray_ok = match tray::create(&handle) {
                Ok(()) => true,
                Err(error) => {
                    eprintln!("overture: could not create the tray icon: {error}");
                    false
                }
            };

            if let Ok(mut tray_state) = app.state::<ShellRuntime>().tray_ok.lock() {
                *tray_state = tray_ok;
            }

            app.manage(keepawake::KeepAwakeController::new(preferences.keep_awake));
            keepawake::start_monitor(handle.clone());

            std::thread::spawn(move || engine::launch(handle));

            Ok(())
        })
        .on_window_event(|window, event| {
            // Closing the main window quits the app so the engine and its browser children never linger.
            if matches!(event, tauri::WindowEvent::CloseRequested { .. }) {
                window.app_handle().exit(0);
            }
        });

    let app = match builder.build(tauri::generate_context!()) {
        Ok(app) => app,
        Err(error) => {
            eprintln!("overture: could not start the shell: {error}");
            std::process::exit(1);
        }
    };

    app.run(|handle, event| {
        if let tauri::RunEvent::Exit = event {
            keepawake::release(handle);
            engine::shutdown(handle);
        }
    });
}
