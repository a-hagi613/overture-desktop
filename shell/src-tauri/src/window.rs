//! The main window and the config the UI reads (`docs/SPEC.md` §4.1).
//!
//! The window is created only after the engine is healthy, so the shell can inject the one-time bearer token before
//! the UI's first script runs. A Tauri initialization script is used instead of `eval`, so it is in place for the
//! engine origin on every load. The token never appears in a URL, a log or a shipped file.

use tauri::{AppHandle, Manager, WebviewWindowBuilder};

use crate::SHELL_WINDOW_LABEL;

/// Builds the main window. `url` and `token` are the engine origin and its bearer token; omit both for the local
/// fallback page.
///
/// Safe to call from any thread: Tauri dispatches the build to the main thread. Call it directly rather than from a
/// `run_on_main_thread` closure, where WebView2 creation inside the event loop deadlocks on Windows (wry issue #583).
pub fn build_main(
    app: &AppHandle,
    url: Option<&str>,
    token: Option<&str>,
    server_origin: Option<&str>,
    reveal: bool,
    title: Option<&str>,
) -> Result<(), String> {
    let config = app
        .config()
        .app
        .windows
        .iter()
        .find(|window| window.label == SHELL_WINDOW_LABEL)
        .ok_or_else(|| "the main window configuration is missing".to_string())?;
    let mut builder = WebviewWindowBuilder::from_config(app, config)
        .map_err(|error| format!("could not build the main window: {error}"))?
        .visible(false);

    if let (Some(url), Some(token)) = (url, token) {
        builder = builder.initialization_script(injection_script(
            url,
            token,
            server_origin.unwrap_or(crate::config::DEFAULT_SERVER_ORIGIN),
        )?);
    }

    let window = builder
        .build()
        .map_err(|error| format!("could not show the main window: {error}"))?;

    if let Some(title) = title {
        let _ = window.set_title(title);
    }

    if let Some(url) = url {
        let parsed = tauri::Url::parse(url).map_err(|error| format!("bad engine URL: {error}"))?;

        window
            .navigate(parsed)
            .map_err(|error| format!("the window could not load the engine: {error}"))?;
    }

    if reveal {
        let _ = window.show();
        let _ = window.set_focus();
    }

    Ok(())
}

/// Shows the existing main window, or builds the local fallback when no window exists yet.
pub fn show_fallback(app: &AppHandle, title: &str) {
    if let Some(window) = app.get_webview_window(SHELL_WINDOW_LABEL) {
        let _ = window.set_title(title);
        let _ = window.show();
        let _ = window.set_focus();

        return;
    }

    if let Err(error) = build_main(app, None, None, None, true, Some(title)) {
        eprintln!("overture: could not show the fallback window: {error}");
    }
}

fn injection_script(url: &str, token: &str, server_origin: &str) -> Result<String, String> {
    let base_url = serde_json::to_string(url)
        .map_err(|error| format!("could not encode the engine URL: {error}"))?;
    let engine_token = serde_json::to_string(token)
        .map_err(|error| format!("could not encode the engine token: {error}"))?;
    let server_origin = serde_json::to_string(server_origin)
        .map_err(|error| format!("could not encode the account server: {error}"))?;

    Ok(format!(
        "Object.defineProperty(globalThis, \"overture\", {{ value: {{ engineBaseUrl: {base_url}, engineToken: {engine_token}, serverOrigin: {server_origin} }}, writable: false, configurable: false }});"
    ))
}

#[cfg(test)]
mod tests {
    use super::injection_script;

    #[test]
    fn injects_the_origin_token_and_account_server_as_json_literals() {
        let script = injection_script(
            "http://127.0.0.1:51423",
            "a1b2",
            "https://overture-next.example.workers.dev",
        )
        .expect("script");

        assert!(script.contains("engineBaseUrl: \"http://127.0.0.1:51423\""));
        assert!(script.contains("engineToken: \"a1b2\""));
        assert!(script.contains("serverOrigin: \"https://overture-next.example.workers.dev\""));
        assert!(script.contains("Object.defineProperty(globalThis, \"overture\""));
    }
}
