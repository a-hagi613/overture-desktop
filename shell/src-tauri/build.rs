//! Build script for the Tauri shell.
//!
//! It refuses a release build that enables the agent-only `dev-mcp` bridge (`docs/SPEC.md` §4.1). The matching
//! `compile_error!` in `lib.rs` covers the library target; this covers the binary and every dependency build.

fn main() {
    let dev_mcp = std::env::var_os("CARGO_FEATURE_DEV_MCP").is_some();
    let release = std::env::var("PROFILE").as_deref() == Ok("release");

    if dev_mcp && release {
        panic!(
            "the dev-mcp feature is debug-only; a release build must never include the Tauri MCP bridge"
        );
    }

    tauri_build::build();
}
