# The Overture desktop shell

Tauri 2.13 shell for Windows and macOS (`docs/SPEC.md` §4.1, §5). The Rust side only owns window, tray, autostart,
notifications, updater, keychain, keep-awake and the engine sidecar lifecycle; every business rule lives in the Bun
engine.

## Layout

```
shell/
  src-tauri/
    Cargo.toml            Tauri 2.13.x, official plugins, keyring, keepawake
    build.rs              refuses a release build that enables dev-mcp
    tauri.conf.json       window, strict CSP, one externalBin, staged Drizzle resource, updater endpoints
    capabilities/
      remote-webview.json only notification, open-URL and updater check for http://127.0.0.1:*
      engine-sidecar.json the one shell scope (the sidecar, no arguments) and no window
    assets/               local "starting" page shown until the engine is healthy
    icons/                installer and tray icons
    resources/engine/     staged `engine/drizzle` (the README is the pre-P2 placeholder)
    src/main.rs           thin passthrough
    src/lib.rs            builder, plugin order, setup and exit
    src/engine.rs         sidecar spawn, stdin handshake, engine.ready, health probe, shutdown
    src/process_group.rs  POSIX process group / Windows Job Object teardown
    src/keychain.rs       database key read/create, key-loss state
    src/keepawake.rs      no-sleep policy and assertion
    src/power.rs          AC power detection
    src/settings.rs       shell settings + autostart
    src/smoke.rs          packaged smoke report
    src/tray.rs           tray icon and menu
    src/window.rs         main window + injected UI config
  vendor/tauri-plugin-mcp-bridge/  see VENDORED.md (upstream pins Tauri 2.12)
```

## Build and test

Windows and macOS only. The devbox has no Rust toolchain; GitHub Actions builds and smoke-tests both installers.

```sh
bun install
bun run scripts/build-sidecar.ts   # compiles the sidecar + stages engine/drizzle (also runs as beforeBuildCommand)
bun run tauri dev                  # needs Rust and the platform webview
bun run tauri build --bundles nsis # Windows; use --bundles dmg on macOS
bun run scripts/packaged-smoke.ts  # after a build: launches the app with --smoke-report
```

`bun run tauri` resolves the CLI from the repository root and finds `shell/src-tauri` automatically.

## Shell ↔ engine contract

The sidecar is the real engine (`engine/src/index.ts`). The shell writes one JSON object to its stdin and **closes
it**, because the engine reads the handshake to EOF (secrets never use argv or env):

```json
{"apiToken":"<64 lowercase hex>","dbKey":"<32-byte base64>","dbPath":"<absolute>","port":0,"parentPid":1234,"version":"0.1.0"}
```

`port: 0` lets the kernel choose. The engine migrates the database and prints one line when it is listening:

```json
{"event":"engine.ready","port":51423,"url":"http://127.0.0.1:51423"}
```

Every engine request needs `Authorization: Bearer <apiToken>`; the shell probes `GET /api/v1/health` first without
the token (expects `401`) and then with it (expects `200`) before it loads the origin. On exit the shell sends
`SIGTERM`, waits briefly and kills the process group (POSIX) or the Job Object (Windows); the engine also exits when
its parent disappears.

`engine/src/config.ts` is the authoritative handshake schema; `scripts/sidecar-contract.ts` mirrors it for the build
script, the shell and the tests, and both are typechecked.

The window is created only after health so it can install an initialization script before the UI runs. That script
sets `globalThis.overture = { engineBaseUrl, engineToken }`, which is what `web/src/lib/engine.ts` reads; the token
never appears in the URL. The engine owns serving the built `web/dist` bundle on that origin (the P2/P6 integration).

## Shell settings

Autostart and keep-awake belong to the shell, not the engine's database. They live in
`<app data>/desktop.json`:

```json
{ "keepAwake": true, "startAtLogin": false }
```

Defaults are keep-awake on and autostart off. The engine runs as the same user and may rewrite the file; the shell
re-reads it every minute. The database key stays in the OS keychain (`com.overture.desktop` /
`engine-db-master-key`), base64-encoded for the engine handshake, and is never written to this file.

## Capabilities

- `remote-webview` applies only to `http://127.0.0.1:*`, with `local: false`: notification, open-URL (`https://*`)
  and an updater check. No `fs`, `shell`, `process`, `http` or core permissions.
- `engine-sidecar` targets no window. It documents the shell plugin's only executable (`overture-engine`, no
  arguments, sidecar) for auditing; the Rust shell spawns it directly.

The CSP is strict (`default-src 'self'`, `script-src 'self'`, `object-src 'none'`) and only allows loopback
connections.

## Agent debugging and the MCP bridge

The Tauri MCP bridge is compiled only when the `dev-mcp` feature is passed in a debug build:

```sh
bun run tauri dev --features dev-mcp
```

It binds `127.0.0.1:9223` for the local MCP server. `build.rs` panics and `lib.rs` fails to compile if a release
build enables the feature; CI never passes it.

## Updater signing (owner only)

1. Generate the key once on the owner's machine: `bun run tauri signer generate -w overture-updater.key`.
2. Add the private key and its password as GitHub Actions secrets `TAURI_SIGNING_PRIVATE_KEY` and
   `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.
3. Add the public key as the repository variable `TAURI_UPDATER_PUBKEY`.
4. Push a `v*` tag. `release.yml` builds both installers, signs the updater artifacts and uploads `latest.json`;
   without the variable/secrets it produces unsigned installers only.

The private key never enters the repository, `tauri.conf.json` or a build log.

## Packaged smoke

`scripts/packaged-smoke.ts` mounts the macOS DMG (or runs the Windows packaged binary) and launches the app with
`--smoke-report=<tmp>`, so the bundled `Contents/MacOS` layout is what is tested. It requires the report to prove: the engine's authenticated health route returns `200` (and `401` without the token), the bundled migrations
directory exists next to the executable (Windows `drizzle`, macOS `Contents/MacOS/drizzle` plus the Resources copy),
the tray icon was created, the window navigated to the engine origin, and the sidecar process is gone after the app
exits. It also fails when no NSIS/DMG installer artifact is present.
