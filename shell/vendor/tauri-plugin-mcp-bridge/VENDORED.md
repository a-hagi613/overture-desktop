# Vendored: `tauri-plugin-mcp-bridge` 0.13.2

The agent-only Tauri MCP bridge (`docs/SPEC.md` §4.1, §22) is vendored because the published crate pins
`tauri = "~2.12.2"`, while `docs/SPEC.md` §5 pins the shell to Tauri 2.13.x. Cargo resolves optional dependencies
too, so the mismatch breaks the lockfile even when `dev-mcp` is off.

- Source: the `tauri-plugin-mcp-bridge` 0.13.2 crate tarball from crates.io, published from
  `hypothesi/mcp-server-tauri` (`packages/tauri-plugin-mcp-bridge`).
- License: MIT, copied unchanged in `LICENSE`.
- Changes:
  - `Cargo.toml` sets `tauri = "=2.13.0"` instead of `~2.12.2`.
  - The Linux `webkit2gtk`/`cairo-rs`/`gio` target dependencies are removed and `src/screenshot/linux.rs` returns
    `PlatformUnsupported`. Tauri 2.13 links `webkit2gtk 3`, upstream pins `webkit2gtk 2`, and Cargo refuses two
    packages that link the same native library. Overture ships Windows and macOS only (`docs/SPEC.md` §1), so the
    Linux native-screenshot path is unused.
- Delete this directory and switch back to the crates.io dependency as soon as upstream supports Tauri 2.13.
