//! The engine sidecar lifecycle (`docs/SPEC.md` §4.1).
//!
//! Spawn the compiled Bun engine through the scoped shell plugin, write the one JSON handshake to its stdin and
//! close it (the engine reads stdin to EOF), wait for its `engine.ready` line and authenticated health route, load
//! it in the window, and kill the whole process group on exit. No business logic lives here.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Stdio};
use std::sync::mpsc::{Receiver, RecvTimeoutError};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};
use tauri_plugin_shell::ShellExt;

use crate::process_group::ProcessGroup;
use crate::smoke::{EngineReport, MigrationsReport, SmokeReport, WindowReport};

/// The externalBin name in `tauri.conf.json`, without the target triple.
pub const SIDECAR_NAME: &str = "overture-engine";

/// How long the real engine may take to migrate, bind and answer health.
const READY_TIMEOUT: Duration = Duration::from_secs(60);
const HEALTH_TIMEOUT: Duration = Duration::from_secs(60);
#[cfg(unix)]
const STOP_GRACE: Duration = Duration::from_secs(3);

/// The one running engine, stored so the app can kill its process tree on exit.
#[derive(Default)]
pub struct EngineState(pub Mutex<Option<RunningEngine>>);

/// A spawned engine and its process-group/job-object container.
pub struct RunningEngine {
    child: Child,
    group: ProcessGroup,
    pub pid: u32,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LaunchPayload<'a> {
    api_token: &'a str,
    db_key: &'a str,
    db_path: String,
    port: u16,
    parent_pid: u32,
    recovery_mode: bool,
    server_origin: &'a str,
    version: &'a str,
    /// A release build on the user's machine may submit; a debug build and CI may only use fixture hosts.
    packaged: bool,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "event")]
enum EngineEvent {
    #[serde(rename = "engine.ready")]
    Ready { port: u16, url: String },
}

#[derive(Debug, Deserialize)]
#[serde(tag = "event")]
enum RecoveryEvent {
    #[serde(rename = "recovery.imported")]
    Imported { key: String },
}

/// Reads a recovered master key the engine proved and hands it back to the shell.
fn parse_recovery_line(line: &str) -> Option<String> {
    let event: RecoveryEvent = serde_json::from_str(line.trim()).ok()?;

    match event {
        RecoveryEvent::Imported { key } => {
            if crate::keychain::is_valid_key(&key) {
                Some(key)
            } else {
                None
            }
        }
    }
}

/// Reads one `engine.ready` line; other stdout lines are engine logs.
fn parse_ready_line(line: &str) -> Option<EngineEvent> {
    let event: EngineEvent = serde_json::from_str(line.trim()).ok()?;

    match &event {
        EngineEvent::Ready { port, .. } => {
            if *port == 0 {
                return None;
            }
        }
    }

    Some(event)
}

fn parse_status(head: &[u8]) -> Option<u16> {
    let text = std::str::from_utf8(head).ok()?;
    let line = text.split("\r\n").next()?;

    line.split_whitespace().nth(1)?.parse().ok()
}

fn random_token() -> Result<String, String> {
    let mut bytes = [0u8; 32];

    getrandom::fill(&mut bytes).map_err(|error| format!("no CSPRNG available: {error}"))?;

    Ok(bytes
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect::<String>())
}

fn data_directory(app: &AppHandle) -> Result<PathBuf, String> {
    let directory = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("no app data directory: {error}"))?;

    std::fs::create_dir_all(&directory)
        .map_err(|error| format!("could not create the app data directory: {error}"))?;

    Ok(directory)
}

fn spawn_sidecar(
    app: &AppHandle,
    token: &str,
    db_key: &str,
    db_path: &Path,
    recovery_mode: bool,
) -> Result<(RunningEngine, Receiver<String>), String> {
    let sidecar = app
        .shell()
        .sidecar(SIDECAR_NAME)
        .map_err(|error| format!("could not resolve the engine sidecar: {error}"))?;
    let mut command: std::process::Command = sidecar.into();

    command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    ProcessGroup::prepare(&mut command);

    let mut child = command
        .spawn()
        .map_err(|error| format!("could not spawn the engine: {error}"))?;
    let group = match ProcessGroup::attach(&child) {
        Ok(group) => group,
        Err(error) => {
            let _ = child.kill();
            let _ = child.wait();

            return Err(error);
        }
    };
    let pid = child.id();

    let server_origin = crate::config::server_origin();
    let payload = LaunchPayload {
        api_token: token,
        db_key,
        db_path: db_path.display().to_string(),
        port: 0,
        parent_pid: std::process::id(),
        recovery_mode,
        server_origin: &server_origin,
        version: env!("CARGO_PKG_VERSION"),
        packaged: !cfg!(debug_assertions),
    };
    let line = serde_json::to_string(&payload)
        .map_err(|error| format!("could not encode the launch payload: {error}"))?;
    let mut stdin = child
        .stdin
        .take()
        .ok_or_else(|| "the engine stdin is not piped".to_string())?;

    stdin
        .write_all(line.as_bytes())
        .map_err(|error| format!("could not write the launch payload to the engine: {error}"))?;
    stdin
        .flush()
        .map_err(|error| format!("could not flush the launch payload: {error}"))?;

    // Closing stdin is part of the handshake: the engine reads until EOF before it starts.
    drop(stdin);

    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "the engine stdout is not piped".to_string())?;
    let stderr = child
        .stderr
        .take()
        .ok_or_else(|| "the engine stderr is not piped".to_string())?;
    let (sender, receiver) = std::sync::mpsc::channel();

    std::thread::spawn(move || {
        for line in BufReader::new(stdout).lines() {
            match line {
                Ok(text) => {
                    if sender.send(text).is_err() {
                        break;
                    }
                }
                Err(_) => break,
            }
        }
    });

    std::thread::spawn(move || {
        for line in BufReader::new(stderr).lines() {
            if let Ok(text) = line {
                eprintln!("overture engine: {text}");
            }
        }
    });

    Ok((RunningEngine { child, group, pid }, receiver))
}

fn await_ready(receiver: &Receiver<String>, timeout: Duration) -> Result<EngineEvent, String> {
    let deadline = Instant::now() + timeout;

    loop {
        let remaining = deadline.saturating_duration_since(Instant::now());

        if remaining.is_zero() {
            return Err("the engine did not report a ready port in time".to_string());
        }

        match receiver.recv_timeout(remaining) {
            Ok(line) => {
                if let Some(ready) = parse_ready_line(&line) {
                    return Ok(ready);
                }

                eprintln!("overture engine: {line}");
            }
            Err(RecvTimeoutError::Timeout) => {
                return Err("the engine did not report a ready port in time".to_string());
            }
            Err(RecvTimeoutError::Disconnected) => {
                return Err("the engine exited before it was ready".to_string());
            }
        }
    }
}

fn probe_health(port: u16, token: Option<&str>) -> Option<u16> {
    let address = SocketAddr::from(([127, 0, 0, 1], port));
    let mut stream = TcpStream::connect_timeout(&address, Duration::from_secs(2)).ok()?;

    stream.set_read_timeout(Some(Duration::from_secs(2))).ok()?;

    let authorization = token
        .map(|secret| format!("Authorization: Bearer {secret}\r\n"))
        .unwrap_or_default();
    let request = format!(
        "GET /api/v1/health HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n{authorization}Accept: application/json\r\nConnection: close\r\n\r\n"
    );

    stream.write_all(request.as_bytes()).ok()?;

    let mut buffer = [0u8; 128];
    let read = stream.read(&mut buffer).ok()?;

    parse_status(&buffer[..read])
}

fn poll_health(port: u16, token: &str, timeout: Duration) -> Option<u16> {
    let deadline = Instant::now() + timeout;
    let mut last = probe_health(port, Some(token));

    loop {
        if last == Some(200) || Instant::now() >= deadline {
            return last;
        }

        std::thread::sleep(Duration::from_millis(250));
        last = probe_health(port, Some(token));
    }
}

fn parse_content_type(head: &[u8]) -> Option<String> {
    let text = std::str::from_utf8(head).ok()?;

    text.split("\r\n").skip(1).find_map(|line| {
        let (name, value) = line.split_once(':')?;

        if name.eq_ignore_ascii_case("content-type") {
            Some(value.trim().to_string())
        } else {
            None
        }
    })
}

/// Probes the unauthenticated `GET /` the webview loads, proving the bundled UI is served and not a 404.
fn probe_ui(port: u16) -> Option<(u16, String)> {
    let address = SocketAddr::from(([127, 0, 0, 1], port));
    let mut stream = TcpStream::connect_timeout(&address, Duration::from_secs(2)).ok()?;

    stream.set_read_timeout(Some(Duration::from_secs(2))).ok()?;

    let request = format!(
        "GET / HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAccept: text/html\r\nConnection: close\r\n\r\n"
    );

    stream.write_all(request.as_bytes()).ok()?;

    let mut buffer = [0u8; 2048];
    let read = stream.read(&mut buffer).ok()?;
    let head = &buffer[..read];
    let status = parse_status(head)?;
    let content_type = parse_content_type(head).unwrap_or_default();

    Some((status, content_type))
}

/// Loads the engine origin in the main window.
///
/// The build runs on this engine thread and Tauri marshals it to the main thread itself. Do **not** wrap it in
/// `run_on_main_thread`: that executes the builder inside an event-loop callback, where WebView2 creation deadlocks
/// on Windows (wry issue #583) and the packaged smoke then fails with "the window did not load the engine" although
/// the engine is healthy.
fn create_and_load(app: &AppHandle, url: &str, token: &str, reveal: bool) -> Result<(), String> {
    let server_origin = crate::config::server_origin();

    crate::window::build_main(
        app,
        Some(url),
        Some(token),
        Some(server_origin.as_str()),
        reveal,
        None,
    )
}

fn current_executable() -> String {
    std::env::current_exe()
        .map(|path| path.display().to_string())
        .unwrap_or_default()
}

fn sidecar_path() -> String {
    let name = if cfg!(windows) {
        "overture-engine.exe"
    } else {
        "overture-engine"
    };

    std::env::current_exe()
        .ok()
        .and_then(|path| path.parent().map(|directory| directory.join(name)))
        .map(|path| path.display().to_string())
        .unwrap_or_default()
}

fn candidate_migration_dirs(executable_directory: &Path) -> Vec<PathBuf> {
    let mut candidates = vec![
        executable_directory.join("drizzle"),
        executable_directory.join("resources").join("drizzle"),
    ];

    if cfg!(target_os = "macos") {
        if let Some(contents) = executable_directory.parent() {
            candidates.push(contents.join("Resources").join("drizzle"));
        }
    }

    candidates
}

fn count_sql_files(directory: &Path) -> u64 {
    let Ok(entries) = std::fs::read_dir(directory) else {
        return 0;
    };

    entries
        .flatten()
        .map(|entry| {
            let path = entry.path();

            if path.is_dir() {
                count_sql_files(&path)
            } else if path.extension().is_some_and(|extension| extension == "sql") {
                1
            } else {
                0
            }
        })
        .sum()
}

/// Reports the bundled migrations the engine resolved from its executable folder.
fn migrations_report() -> MigrationsReport {
    let candidates = std::env::current_exe()
        .ok()
        .and_then(|path| path.parent().map(candidate_migration_dirs))
        .unwrap_or_default();
    let found = candidates
        .iter()
        .find(|candidate| candidate.join("meta").join("_journal.json").is_file())
        .or_else(|| candidates.iter().find(|candidate| candidate.is_dir()));

    match found {
        Some(directory) => MigrationsReport {
            dir: directory.display().to_string(),
            exists: true,
            files: count_sql_files(directory),
        },
        None => MigrationsReport {
            dir: candidates
                .first()
                .map(|candidate| candidate.display().to_string())
                .unwrap_or_default(),
            exists: false,
            files: 0,
        },
    }
}

fn show_startup_failure(app: &AppHandle, message: &str) {
    eprintln!("overture: {message}");
    crate::window::show_fallback(app, "Overture — startup failed");
}

fn write_failure_report(path: Option<&Path>, message: &str) {
    if let Some(path) = path {
        let report = SmokeReport {
            ok: false,
            error: Some(message.to_string()),
            version: env!("CARGO_PKG_VERSION").to_string(),
            engine: None,
            migrations: Some(migrations_report()),
            tray: None,
            window: None,
            app_exe: Some(current_executable()),
            sidecar_path: Some(sidecar_path()),
        };

        if let Err(error) = crate::smoke::write_report(path, &report) {
            eprintln!("overture: could not write the smoke report: {error}");
        }
    }
}

/// Starts the engine, waits for health, loads it, or runs the packaged smoke check.
pub fn launch(app: AppHandle) {
    let smoke_report = app.state::<crate::ShellOptions>().smoke_report.clone();

    match launch_inner(&app, smoke_report.as_deref()) {
        Ok(()) => {}
        Err(error) => {
            shutdown(&app);
            write_failure_report(smoke_report.as_deref(), &error);

            if smoke_report.is_some() {
                app.exit(1);
            } else {
                show_startup_failure(&app, &error);
            }
        }
    }
}

fn watch_recovery(app: AppHandle, receiver: Receiver<String>) {
    std::thread::spawn(move || {
        for line in receiver {
            let Some(key) = parse_recovery_line(&line) else {
                continue;
            };

            if let Err(error) = crate::keychain::store(&key) {
                eprintln!("overture: {error}");

                continue;
            }

            app.restart();
        }
    });
}

fn launch_inner(app: &AppHandle, smoke_report: Option<&Path>) -> Result<(), String> {
    let data = data_directory(app)?;
    let db_path = data.join("overture.sqlite");

    let (db_key, recovery_mode) = match crate::keychain::load_or_create() {
        crate::keychain::KeyOutcome::Ready(key) => (key, false),
        crate::keychain::KeyOutcome::Lost(reason) => {
            // The engine still starts so Settings → "Import recovery file" can prove the passphrase and hand the
            // recovered key back over stdout; the temporary key never reaches disk and is never used for storage.
            eprintln!("overture: the database key is unreadable ({reason}); offering recovery");
            (crate::keychain::temporary_key()?, true)
        }
        crate::keychain::KeyOutcome::Unavailable(reason) => {
            return Err(format!("the OS keychain is unavailable: {reason}"));
        }
    };

    let token = random_token()?;
    let (running, receiver) = spawn_sidecar(app, &token, &db_key, &db_path, recovery_mode)?;
    let pid = running.pid;

    {
        let state = app.state::<EngineState>();
        let mut slot = state
            .0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);

        *slot = Some(running);
    }

    let ready = await_ready(&receiver, READY_TIMEOUT)?;
    let (port, engine_url) = match ready {
        EngineEvent::Ready { port, url } => (port, url),
    };

    let authenticated = poll_health(port, &token, HEALTH_TIMEOUT);
    let authenticated_status = authenticated.unwrap_or(0);

    if authenticated != Some(200) {
        return Err(format!(
            "the engine health route answered {authenticated_status} instead of 200"
        ));
    }

    let unauthenticated_status = probe_health(port, None).unwrap_or(0);
    let url = if engine_url.is_empty() {
        format!("http://127.0.0.1:{port}")
    } else {
        engine_url
    };

    let (ui_status, ui_content_type) = match probe_ui(port) {
        Some((status, content_type)) => (status, content_type),
        None => (0, String::new()),
    };

    if ui_status != 200 || !ui_content_type.to_ascii_lowercase().contains("text/html") {
        return Err(format!(
            "the engine UI route answered {ui_status} ({ui_content_type}) instead of a 200 text/html page"
        ));
    }

    let start_url = if recovery_mode && smoke_report.is_none() {
        format!("{url}/onboarding/key-missing")
    } else {
        url.clone()
    };

    create_and_load(app, &start_url, &token, smoke_report.is_none())?;

    if recovery_mode {
        watch_recovery(app.clone(), receiver);
    }

    let tray_ok = app
        .state::<crate::ShellRuntime>()
        .tray_ok
        .lock()
        .map(|value| *value)
        .unwrap_or(false);

    if let Some(path) = smoke_report {
        let report = SmokeReport {
            ok: true,
            error: None,
            version: env!("CARGO_PKG_VERSION").to_string(),
            engine: Some(EngineReport {
                port,
                pid,
                authenticated_status,
                unauthenticated_status,
                ui_status,
                ui_content_type,
            }),
            migrations: Some(migrations_report()),
            tray: Some(tray_ok),
            window: Some(WindowReport { navigated_url: url }),
            app_exe: Some(current_executable()),
            sidecar_path: Some(sidecar_path()),
        };

        crate::smoke::write_report(path, &report)?;
        app.exit(0);
    }

    Ok(())
}

fn stop(mut running: RunningEngine) {
    #[cfg(unix)]
    {
        // SAFETY: `pid` is the engine's process id; the engine handles SIGTERM and closes its database.
        unsafe {
            libc::kill(running.pid as libc::pid_t, libc::SIGTERM);
        }

        let deadline = Instant::now() + STOP_GRACE;

        while Instant::now() < deadline {
            match running.child.try_wait() {
                Ok(Some(_)) | Err(_) => break,
                Ok(None) => std::thread::sleep(Duration::from_millis(50)),
            }
        }
    }

    running.group.terminate(&mut running.child);
}

/// Kills the engine's process tree. Safe to call more than once.
pub fn shutdown(app: &AppHandle) {
    if let Some(state) = app.try_state::<EngineState>() {
        let running = state
            .0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .take();

        if let Some(running) = running {
            stop(running);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{parse_content_type, parse_ready_line, parse_recovery_line, parse_status};

    #[test]
    fn reads_the_ui_content_type_and_smoke_key_event() {
        let head = b"HTTP/1.1 200 OK\r\ncontent-type: text/html; charset=utf-8\r\nx-content-type-options: nosniff\r\n\r\n";

        assert_eq!(parse_status(head), Some(200));
        assert_eq!(
            parse_content_type(head),
            Some("text/html; charset=utf-8".to_string())
        );

        let key = base64::Engine::encode(&base64::engine::general_purpose::STANDARD, [7u8; 32]);
        let line = format!(r#"{{"event":"recovery.imported","key":"{key}"}}"#);

        assert_eq!(parse_recovery_line(&line), Some(key));
        assert!(parse_recovery_line(r#"{"event":"recovery.imported","key":"short"}"#).is_none());
        assert!(parse_recovery_line("a log line").is_none());
    }

    #[test]
    fn parses_the_engine_ready_line_and_rejects_impossible_ports() {
        let line = r#"{"event":"engine.ready","port":51423,"url":"http://127.0.0.1:51423"}"#;

        match parse_ready_line(line) {
            Some(super::EngineEvent::Ready { port, url }) => {
                assert_eq!(port, 51423);
                assert_eq!(url, "http://127.0.0.1:51423");
            }
            None => panic!("the ready line did not parse"),
        }

        assert!(parse_ready_line(
            r#"{"event":"engine.ready","port":0,"url":"http://127.0.0.1:0"}"#
        )
        .is_none());
        assert!(parse_ready_line(
            r#"{"event":"engine.ready","port":70000,"url":"http://127.0.0.1:70000"}"#
        )
        .is_none());
        assert!(parse_ready_line(r#"{"event":"ready","port":51423,"url":"x"}"#).is_none());
        assert!(parse_ready_line("a log line").is_none());
    }

    #[test]
    fn reads_http_status_codes() {
        assert_eq!(parse_status(b"HTTP/1.1 200 OK\r\n"), Some(200));
        assert_eq!(parse_status(b"HTTP/1.1 401 Unauthorized\r\n"), Some(401));
        assert_eq!(parse_status(b"garbage"), None);
    }
}
