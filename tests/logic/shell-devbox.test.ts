/**
 * The Linux devbox check for the desktop shell (`docs/SPEC.md` §20 devbox testing, §22 agent testing).
 *
 * CI builds and smoke-tests the Windows and macOS installers; the devbox proves the same shell contract on a Linux
 * debug build under a virtual display. These tests pin the script's assertions and the documentation that tells an
 * agent how to run it and what the Tauri MCP bridge cannot do against the engine origin.
 */

import { describe, expect, test } from "bun:test";

import { accessSync, constants, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..", "..");
const scriptPath = join(root, "scripts", "devbox-shell-check.sh");

function read(relativePath: string): string {
  return readFileSync(join(root, relativePath), "utf8");
}

describe("devbox shell check", () => {
  test("ships an executable script a person can run", () => {
    expect(existsSync(scriptPath)).toBe(true);

    if (existsSync(scriptPath)) {
      expect(() => accessSync(scriptPath, constants.X_OK)).not.toThrow();

      const script = readFileSync(scriptPath, "utf8");

      expect(script).toContain("set -euo pipefail");
      expect(script).toContain("--features dev-mcp");
    }
  });

  test("proves the contract a fresh install must meet", () => {
    const script = readFileSync(scriptPath, "utf8");

    // Fresh profile: the run must not reuse a user's data, database or settings.
    expect(script).toContain("XDG_DATA_HOME");
    expect(script).toContain("mktemp -d");
    // The window loads the built UI from the engine origin, and the tray exists.
    expect(script).toContain("xdotool search --name '^Overture$'");
    expect(script).toContain("import -window");
    expect(script).toContain("tray-icon");
    // Migrations ran, and the sidecar is the app's child.
    expect(script).toContain("__drizzle_migrations");
    expect(script).toContain('pgrep -P "$APP_PID"');
    // Single instance hands off, and closing the window leaves no orphan.
    expect(script).toContain("wmctrl -c");
    expect(script).toContain("survived the app exit");
    expect(script).toContain("second launch");
    // The app starts outside the checkout, so the engine's development `web/dist` fallback cannot stand in for the
    // staged resources: a build that forgot to stage the UI must fail this check instead of passing on the source tree.
    expect(script).toContain('cd "$OUT"');
  });
});

describe("devbox documentation", () => {
  test("shell/README documents the devbox check and its prerequisites", () => {
    const readme = read("shell/README.md");

    expect(readme).toContain("scripts/devbox-shell-check.sh");
    expect(readme).toContain("dbus-run-session");
    expect(readme).toContain("--features dev-mcp");
    expect(readme).toContain("gnome-keyring");
  });

  test("shell/README says what the MCP bridge cannot do against the engine origin", () => {
    const readme = read("shell/README.md");

    // The JS tools need `window.__TAURI__` on the page; the engine origin does not expose it (and must not), so the
    // native window tools and OS screenshots are the proof on Windows and Linux.
    expect(readme).toContain("webview_execute_js");
    expect(readme).toContain("manage_window");
    expect(readme).toContain("window.__TAURI__");
  });
});
