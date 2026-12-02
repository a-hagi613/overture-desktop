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

Windows and macOS ship. GitHub Actions builds and smoke-tests both installers; the devbox runs a Linux debug build
under a virtual display for the same shell contract (`docs/SPEC.md` §20).

```sh
bun install
bun run scripts/build-sidecar.ts   # compiles the sidecar + stages engine/drizzle (also runs as beforeBuildCommand)
bun run tauri dev                  # needs Rust and the platform webview
bun run tauri build --bundles nsis # Windows; use --bundles dmg on macOS
bun run scripts/packaged-smoke.ts  # after a build: launches the app with --smoke-report
```

`bun run tauri` resolves the CLI from the repository root and finds `shell/src-tauri` automatically.

### Devbox Linux check

CI never builds Linux, but a Linux debug build boots the real shell, sidecar and UI, which is how an agent proves a
change without a Windows or macOS machine (`docs/SPEC.md` §20, §22):

```sh
rustup toolchain install stable
sudo apt install libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev librsvg2-dev \
  libsoup-3.0-dev xvfb openbox wmctrl xdotool imagemagick gnome-keyring dbus-x11

bun run scripts/build-sidecar.ts
cargo build --manifest-path shell/src-tauri/Cargo.toml --features dev-mcp
dbus-run-session -- scripts/devbox-shell-check.sh /tmp/overture-check   # screenshots + logs land there
bun run scripts/packaged-smoke.ts                                       # the same smoke report CI checks
```

`scripts/devbox-shell-check.sh` boots the app on a fresh profile under Xvfb with a window manager and a headless
keyring, then asserts: the sidecar starts and the engine migrates its database, the window shows the **built UI**
served by the engine origin (screenshot in the output directory), the tray icon exists, a second launch hands off to
the first instance, and closing the window exits the app with no orphan sidecar. It ignores the `dev-mcp` bridge:
that is for the agent, not the check.

The Linux layout has the sidecar, `drizzle/` and `web/` beside the binary, exactly as an installer lays them out, so
the same resource resolution runs here as on Windows and macOS.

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

What an agent can actually ask it, given the window loads the **engine origin** and not a Tauri asset page:

- `manage_window` (`list`/`info`) is native: it reports the window label, title, size and URL, so it proves the UI the
  app loaded is the engine origin (`http://127.0.0.1:<port>/...`) rather than a blank page or a 404.
- `webview_execute_js`, `webview_find_element`, `webview_dom_snapshot`, `webview_interact` and `webview_screenshot`
  wait on `window.__TAURI__` inside the page to send results back. The engine origin does not expose it — and must
  not, because that would hand IPC to a remote page — so on Windows and Linux they time out; macOS evaluates through
  native WKWebView and works. Use `manage_window` plus an OS screenshot (`import -window`, Xvfb) for proof on those
  platforms; the engine origin serves the same bundle a browser can load for DOM-level checks.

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
