//! The packaged smoke report (`docs/SPEC.md` §20).
//!
//! The packaged app is launched with `--smoke-report=<path>`; the shell writes what it proved (authenticated health,
//! bundled migrations, tray, window origin) and exits. `scripts/packaged-smoke.ts` verifies the report and that the
//! sidecar process is gone.

use std::path::{Path, PathBuf};

use serde::Serialize;

/// One engine fact the smoke test must prove.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineReport {
    pub port: u16,
    pub pid: u32,
    pub authenticated_status: u16,
    pub unauthenticated_status: u16,
    /// The status of an unauthenticated `GET /`, which must serve the bundled UI instead of a 404.
    pub ui_status: u16,
    /// The `Content-Type` of that response; the smoke test requires `text/html`.
    pub ui_content_type: String,
}

/// The bundled migrations directory the sidecar resolved from its executable folder.
#[derive(Debug, Serialize)]
pub struct MigrationsReport {
    pub dir: String,
    pub exists: bool,
    pub files: u64,
}

/// The engine origin the window loaded.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowReport {
    pub navigated_url: String,
}

/// The smoke report written by the packaged app and read by CI.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SmokeReport {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    pub version: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub engine: Option<EngineReport>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub migrations: Option<MigrationsReport>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tray: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub window: Option<WindowReport>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub app_exe: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sidecar_path: Option<String>,
}

/// Accepts a report path only inside the OS temporary directory.
///
/// The smoke flag is a local test hook on a shipped binary, so it must never become a way to write JSON over an
/// arbitrary file (`docs/SPEC.md` §16). CI creates a fresh directory under the system temp directory.
pub fn allowed_report_path(candidate: PathBuf) -> Option<PathBuf> {
    let parent = candidate.parent()?.canonicalize().ok()?;
    let temporary = std::env::temp_dir().canonicalize().ok()?;

    if !parent.starts_with(&temporary) {
        eprintln!("overture: ignoring --smoke-report outside the temporary directory");

        return None;
    }

    Some(candidate)
}

/// Reads the smoke report path from the command line, hardened to the temp directory.
pub fn report_path_from_arguments() -> Option<PathBuf> {
    let candidate = std::env::args()
        .find_map(|argument| argument.strip_prefix("--smoke-report=").map(PathBuf::from))?;

    allowed_report_path(candidate)
}

/// Writes the report, creating the report directory when the runner points at a fresh temp folder.
pub fn write_report(path: &Path, report: &SmokeReport) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|error| format!("could not create the report directory: {error}"))?;
    }

    let text = serde_json::to_string_pretty(report)
        .map_err(|error| format!("could not encode the smoke report: {error}"))?;

    std::fs::write(path, text).map_err(|error| format!("could not write the smoke report: {error}"))
}

#[cfg(test)]
mod tests {
    use super::allowed_report_path;

    #[test]
    fn accepts_a_new_directory_inside_the_temporary_root() {
        let directory = std::env::temp_dir().join(format!(
            "overture-smoke-report-test-{}",
            std::process::id()
        ));
        std::fs::create_dir_all(&directory).expect("create the temp directory");
        let candidate = directory.join("report.json");

        assert_eq!(allowed_report_path(candidate.clone()), Some(candidate));

        let _ = std::fs::remove_dir_all(directory);
    }

    #[test]
    fn refuses_a_path_outside_the_temporary_root() {
        let temporary = std::env::temp_dir();
        let outside = temporary
            .parent()
            .map(|parent| parent.join("overture-smoke-report.json"))
            .expect("the temp directory has a parent");

        assert_eq!(allowed_report_path(outside), None);
    }
}
