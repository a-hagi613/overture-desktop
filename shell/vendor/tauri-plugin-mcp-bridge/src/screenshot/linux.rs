use super::{Screenshot, ScreenshotError};
use tauri::{Runtime, WebviewWindow};

/// WebKitGTK capture is disabled in the vendored copy.
///
/// Upstream pins `webkit2gtk 2.0`, but Tauri 2.13 links `webkit2gtk 3`; Cargo refuses two packages that link the
/// same native library. Overture ships Windows and macOS only (`docs/SPEC.md` §1), so the Linux capture path is a
/// typed "unsupported" result instead of a second WebKit toolchain.
pub fn capture_viewport<R: Runtime>(window: &WebviewWindow<R>) -> Result<Screenshot, ScreenshotError> {
    let _ = window;

    Err(ScreenshotError::PlatformUnsupported)
}
