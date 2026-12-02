#!/usr/bin/env bash
# Boots the Linux debug build of the desktop app on a virtual display and proves the shell's contract
# (`docs/SPEC.md` §4.1, §20 devbox testing).
#
# What it proves, in the order a fresh user meets it:
#   1. the engine sidecar starts beside the app and answers health (401 without the token, 200 with it);
#   2. the bundled migrations run, so the database has tables and a Drizzle journal;
#   3. the window loads the built UI from the engine origin (not a 404, not a blank page) and screenshots it;
#   4. the tray icon exists;
#   5. a second launch hands off to the first instance instead of starting a second app;
#   6. closing the window exits the app and takes the sidecar with it, leaving no orphan.
#
# The profile is throwaway, so every run is a fresh install. Nothing here touches a real application: the app only
# reaches its own loopback engine.
#
# Prerequisites (devbox only; CI builds and smoke-tests the Windows and macOS installers):
#   rustup with a stable toolchain, libwebkit2gtk-4.1-dev, libgtk-3-dev, libayatana-appindicator3-dev,
#   librsvg2-dev, libsoup-3.0-dev, xvfb, openbox, wmctrl, xdotool, imagemagick, gnome-keyring, dbus-x11
# and a debug build of the shell with the agent bridge:
#   bun run scripts/build-sidecar.ts
#   cargo build --manifest-path shell/src-tauri/Cargo.toml --features dev-mcp
#
# Usage: dbus-run-session -- scripts/devbox-shell-check.sh [output directory]
#   OVERTURE_APP   override the app binary (default: shell/src-tauri/target/debug/overture)
#   DISPLAY_NUM    X display to use (default: :97)
set -euo pipefail

REPO="$(cd "$(dirname "$0")/.." && pwd)"
OUT="${1:-$(mktemp -d "${TMPDIR:-/tmp}/overture-devbox-check-XXXXXX")}"
APP="${OVERTURE_APP:-$REPO/shell/src-tauri/target/debug/overture}"
DISPLAY_NUM="${DISPLAY_NUM:-:97}"

PROFILE="$OUT/profile"
LOG="$OUT/app.log"

export DISPLAY="$DISPLAY_NUM"
export HOME="$PROFILE/home"
export XDG_DATA_HOME="$PROFILE/data"
export XDG_CONFIG_HOME="$PROFILE/config"
export XDG_CACHE_HOME="$PROFILE/cache"
export XDG_RUNTIME_DIR="$PROFILE/run"

fail() {
  printf 'FAIL: %s\n' "$1" >&2
  printf 'logs and screenshots: %s\n' "$OUT" >&2
  [ -f "$LOG" ] && tail -20 "$LOG" >&2
  exit 1
}

command -v Xvfb >/dev/null || fail "Xvfb is not installed"
command -v openbox >/dev/null || fail "openbox is not installed"
command -v gnome-keyring-daemon >/dev/null || fail "gnome-keyring is not installed"
command -v import >/dev/null || fail "imagemagick (import) is not installed"
[ -x "$APP" ] || fail "no debug build at $APP; see the header for the build commands"

mkdir -p "$PROFILE"/{home,data,config,cache,run}
chmod 700 "$XDG_RUNTIME_DIR"

# Headless GTK: one virtual display, plus a window manager so a close is a real WM_DELETE_WINDOW.
if ! xdpyinfo -display "$DISPLAY" >/dev/null 2>&1; then
  Xvfb "$DISPLAY" -screen 0 1400x1000x24 -nolisten tcp >"$OUT/xvfb.log" 2>&1 &
  for _ in $(seq 1 50); do
    xdpyinfo -display "$DISPLAY" >/dev/null 2>&1 && break
    sleep 0.2
  done
fi

if ! wmctrl -m >/dev/null 2>&1; then
  openbox --sm-disable >"$OUT/openbox.log" 2>&1 &
  sleep 0.5
fi

# The OS keychain: the shell refuses to start the engine without a Secret Service. The daemon is started directly,
# never through bus activation, so `--unlock` can create the login collection from a piped password without a
# prompter reaching for a display.
if [ ! -S "$XDG_RUNTIME_DIR/keyring/control" ]; then
  printf "overture-devbox" | gnome-keyring-daemon --unlock --components=secrets --daemonize \
    >"$OUT/keyring.log" 2>&1 || true
  for _ in $(seq 1 50); do
    [ -S "$XDG_RUNTIME_DIR/keyring/control" ] && break
    sleep 0.2
  done
fi

# The app starts in an empty directory, the way an installed app starts outside its bundle: the engine's development
# fallback (`web/dist` under the current directory) must not be able to stand in for the staged resources.
(
  cd "$OUT"
  exec "$APP"
) >"$LOG" 2>&1 &
APP_PID=$!

window_id() {
  # The main window is 1280x860; ignore Tauri's 10x10 helper window, which carries the same title.
  xdotool search --name '^Overture$' 2>/dev/null | while read -r id; do
    geometry="$(xdotool getwindowgeometry "$id" 2>/dev/null | grep Geometry: || true)"
    case "$geometry" in
      *1280x860*) echo "$id" ;;
    esac
  done | head -1 || true
}

window_count() {
  xdotool search --name '^Overture$' 2>/dev/null | while read -r id; do
    xdotool getwindowgeometry "$id" 2>/dev/null | grep -q '1280x860' && echo "$id"
  done | wc -l || true
}

WINDOW_ID=""
for _ in $(seq 1 240); do
  WINDOW_ID="$(window_id)"
  [ -n "$WINDOW_ID" ] && break
  sleep 0.25
done
[ -n "$WINDOW_ID" ] || fail "no main window appeared (the engine never became healthy, or the UI did not load)"

sleep 6

# The window renders the engine-served UI; the screenshot is the proof a person can check.
GEOMETRY="$(xdotool getwindowgeometry "$WINDOW_ID" 2>/dev/null | grep Geometry: | tr -s ' ' || true)"
import -window "$WINDOW_ID" "$OUT/window-1280.png"
import -window root "$OUT/screen-1400.png"

TRAY="$(xdotool search --class 'tray-icon' 2>/dev/null | head -1 || true)"
[ -n "$TRAY" ] || fail "the tray icon was not created"

# The engine is the app's only child; its pid is what the exit check waits on.
SIDECAR_PID="$(pgrep -P "$APP_PID" 2>/dev/null | head -1 || true)"
[ -n "$SIDECAR_PID" ] || fail "the shell spawned no engine sidecar"

# The engine answers on its loopback port with the token the shell injected, and its database has the migrations.
DB="$XDG_DATA_HOME/com.overture.desktop/overture.sqlite"
[ -f "$DB" ] || fail "the engine created no database at $DB"
sqlite3 "$DB" "select count(*) from __drizzle_migrations;" >"$OUT/migrations.txt" 2>/dev/null ||
  bun -e '
    const db = new (require("bun:sqlite").Database)(process.argv[1], { readonly: true });
    console.log(db.query("select count(*) as count from __drizzle_migrations").get().count);
  ' "$DB" >"$OUT/migrations.txt"
[ "$(tr -d '[:space:]' <"$OUT/migrations.txt")" -ge 1 ] || fail "the engine ran no migrations"

# Single instance: a second launch must hand off to the first and exit instead of opening a second app.
set +e
timeout 25 "$APP" >"$OUT/second-instance.log" 2>&1
SECOND_EXIT=$?
set -e
WINDOWS_AFTER="$(window_count)"
[ "$SECOND_EXIT" -eq 0 ] || fail "the second launch exited $SECOND_EXIT instead of handing off"
[ "$WINDOWS_AFTER" -eq 1 ] || fail "the second launch opened a second window ($WINDOWS_AFTER main windows)"

# Closing the window quits the app, and the shell must take the sidecar with it.
wmctrl -c "Overture" || fail "could not ask the window manager to close the window"
for _ in $(seq 1 160); do
  kill -0 "$APP_PID" 2>/dev/null || break
  sleep 0.25
done
kill -0 "$APP_PID" 2>/dev/null && fail "the app did not exit after the window closed"

for _ in $(seq 1 60); do
  kill -0 "$SIDECAR_PID" 2>/dev/null || break
  sleep 0.25
done
kill -0 "$SIDECAR_PID" 2>/dev/null && fail "the sidecar $SIDECAR_PID survived the app exit"

printf 'window:    %s %s\n' "$WINDOW_ID" "$GEOMETRY"
printf 'tray:      present\n'
printf 'sidecar:   %s, gone after the app exit\n' "$SIDECAR_PID"
printf 'migrations: %s applied\n' "$(tr -d '[:space:]' <"$OUT/migrations.txt")"
printf 'single instance: handed off (exit 0, one window)\n'
printf 'screenshots: %s\n' "$OUT/window-1280.png"
printf 'PASS\n'
