/**
 * Shell packaging, release wiring and the sidecar lifecycle (`docs/SPEC.md` §4.1, §20).
 *
 * Compiling Tauri needs the Windows and macOS runners, so these tests pin the source-level invariants that CI then
 * proves: one thin `main.rs`, single-instance first, the engine spawned only through the scoped sidecar plugin with
 * a process group, the `dev-mcp` feature kept out of release builds, and both packaging workflows wired.
 */

import { describe, expect, test } from "bun:test";

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { z } from "zod";

import { stageMigrations, stageWebDist } from "../../scripts/build-sidecar.ts";

const root = join(import.meta.dir, "..", "..");
const crate = join(root, "shell", "src-tauri");

const ManifestSchema = z.object({
  scripts: z.record(z.string(), z.string()).optional(),
  devDependencies: z.record(z.string(), z.string()).optional(),
});

function read(relativePath: string): string {
  return readFileSync(join(root, relativePath), "utf8");
}

function indexOfOrFail(text: string, needle: string): number {
  const index = text.indexOf(needle);

  expect(index).toBeGreaterThan(-1);

  return index;
}

describe("Rust crate layout", () => {
  test("main.rs is a thin passthrough into the library", () => {
    const main = readFileSync(join(crate, "src", "main.rs"), "utf8");

    expect(main).toContain("overture_lib::run()");
    expect(main).not.toContain("tauri::Builder");
    expect(main).not.toContain("generate_context!");
  });

  test("all shell code lives in lib.rs and its modules", () => {
    const lib = readFileSync(join(crate, "src", "lib.rs"), "utf8");

    expect(lib).toContain("pub fn run()");

    for (const module of [
      "engine",
      "keychain",
      "keepawake",
      "power",
      "process_group",
      "settings",
      "smoke",
      "tray",
    ]) {
      expect(lib).toContain(`mod ${module};`);
      expect(existsSync(join(crate, "src", `${module}.rs`))).toBe(true);
    }
  });

  test("pins Tauri 2.13.x and every official plugin", () => {
    const cargo = readFileSync(join(crate, "Cargo.toml"), "utf8");

    expect(cargo).toMatch(/tauri\s*=\s*\{[^}]*version\s*=\s*"=2\.13\./u);
    expect(cargo).toContain('"tray-icon"');

    for (const plugin of [
      "tauri-plugin-single-instance",
      "tauri-plugin-autostart",
      "tauri-plugin-notification",
      "tauri-plugin-updater",
      "tauri-plugin-shell",
      "tauri-plugin-opener",
    ]) {
      expect(cargo).toContain(plugin);
    }

    expect(cargo).toContain("keyring");
    expect(cargo).toContain("keepawake");
  });

  test("registers single-instance first and the dev-mcp bridge only behind its feature", () => {
    const lib = readFileSync(join(crate, "src", "lib.rs"), "utf8");

    expect(
      indexOfOrFail(lib, "tauri_plugin_single_instance::init"),
    ).toBeLessThan(indexOfOrFail(lib, "tauri_plugin_shell::init"));
    expect(lib).toContain('feature = "dev-mcp"');
  });

  test("rejects dev-mcp in a release build at compile time", () => {
    const lib = readFileSync(join(crate, "src", "lib.rs"), "utf8");
    const build = readFileSync(join(crate, "build.rs"), "utf8");
    const cargo = readFileSync(join(crate, "Cargo.toml"), "utf8");

    expect(lib).toMatch(
      /#\[cfg\(all\(\s*feature\s*=\s*"dev-mcp",\s*not\(debug_assertions\)\s*\)\)\]/u,
    );
    expect(lib).toContain("compile_error!");
    expect(build).toContain("CARGO_FEATURE_DEV_MCP");
    expect(build).toContain("PROFILE");
    expect(cargo).toMatch(
      /dev-mcp\s*=\s*\[\s*"dep:tauri-plugin-mcp-bridge"\s*\]/u,
    );
    expect(cargo).toMatch(/default\s*=\s*\[\s*\]/u);
  });

  test("commits a Rust lockfile pinned to Tauri 2.13", () => {
    const lock = readFileSync(join(crate, "Cargo.lock"), "utf8");

    expect(lock).toContain('name = "tauri"\nversion = "2.13.0"');
    expect(lock).toContain('name = "tauri-plugin-mcp-bridge"');
  });

  test("injects the engine origin and token before the UI script runs", () => {
    const windowSource = readFileSync(join(crate, "src", "window.rs"), "utf8");
    const engine = readFileSync(join(crate, "src", "engine.rs"), "utf8");

    expect(windowSource).toContain("initialization_script");
    expect(windowSource).toContain("globalThis");
    expect(windowSource).toContain("engineToken");
    expect(engine).toContain("create_and_load");
    expect(engine).toContain("Some(token)");
  });

  test("spawns the engine in a process group and closes stdin after the handshake", () => {
    const engine = readFileSync(join(crate, "src", "engine.rs"), "utf8");
    const group = readFileSync(join(crate, "src", "process_group.rs"), "utf8");

    expect(engine).toContain("ProcessGroup::prepare");
    expect(engine).toContain("ProcessGroup::attach");
    expect(engine).toContain("write_all(line.as_bytes())");
    expect(engine).toContain("drop(stdin)");
    expect(engine).not.toContain(".args(");
    expect(engine).not.toContain(".env(");
    expect(engine).not.toContain("set_var");
    expect(group).toContain("killpg");
    expect(group).toContain("CreateJobObjectW");
    expect(group).toContain("TerminateJobObject");
  });
});

describe("sidecar build and packaged smoke scripts", () => {
  test("compiles the Bun engine per target with externalBin naming", () => {
    const script = read("scripts/build-sidecar.ts");

    expect(script).toContain("--compile");
    expect(script).toContain("--target");
    expect(script).toContain("SIDECAR_NAME");
    expect(script).toContain("ENGINE_ENTRY");
    expect(script).toContain("TAURI_ENV_TARGET_TRIPLE");
    expect(script).toContain("stageMigrations");
    expect(script).toContain("buildWebUi");
    expect(script).toContain("stageWebDist");
    expect(script).toContain("web/vite.config.ts");
    expect(existsSync(join(root, "engine", "src", "index.ts"))).toBe(true);
    expect(existsSync(join(root, "scripts", "sidecar-contract.ts"))).toBe(true);
  });

  test("stages the built web UI over the placeholder and drops stale files", () => {
    const stagingRoot = mkdtempSync(join(tmpdir(), "overture-web-stage-"));

    try {
      mkdirSync(join(stagingRoot, "web", "dist", "assets"), {
        recursive: true,
      });
      writeFileSync(
        join(stagingRoot, "web", "dist", "index.html"),
        "<html></html>",
      );
      writeFileSync(
        join(stagingRoot, "web", "dist", "assets", "app.js"),
        "console.log(1)",
      );

      const target = join(
        stagingRoot,
        "shell",
        "src-tauri",
        "resources",
        "web",
        "dist",
      );

      mkdirSync(target, { recursive: true });
      writeFileSync(join(target, "README.md"), "placeholder");
      writeFileSync(join(target, "stale.js"), "old");

      const staged = stageWebDist(stagingRoot);

      expect(staged.files).toBe(3);
      expect(existsSync(join(target, "index.html"))).toBe(true);
      expect(existsSync(join(target, "assets", "app.js"))).toBe(true);
      expect(existsSync(join(target, "stale.js"))).toBe(false);
      expect(readFileSync(join(target, "README.md"), "utf8")).toBe(
        "placeholder",
      );
    } finally {
      rmSync(stagingRoot, { recursive: true, force: true });
    }
  });

  test("keeps the web placeholder when web/dist does not exist yet", () => {
    const stagingRoot = mkdtempSync(join(tmpdir(), "overture-web-empty-"));

    try {
      const target = join(
        stagingRoot,
        "shell",
        "src-tauri",
        "resources",
        "web",
        "dist",
      );

      mkdirSync(target, { recursive: true });
      writeFileSync(join(target, "README.md"), "placeholder");

      const staged = stageWebDist(stagingRoot);

      expect(staged.files).toBe(1);
      expect(existsSync(join(target, "README.md"))).toBe(true);
    } finally {
      rmSync(stagingRoot, { recursive: true, force: true });
    }
  });

  test("stages real migrations over the placeholder and drops stale files", () => {
    const stagingRoot = mkdtempSync(join(tmpdir(), "overture-stage-"));

    try {
      mkdirSync(join(stagingRoot, "engine", "drizzle", "meta"), {
        recursive: true,
      });
      writeFileSync(
        join(stagingRoot, "engine", "drizzle", "0001_init.sql"),
        "select 1;",
      );
      writeFileSync(
        join(stagingRoot, "engine", "drizzle", "meta", "_journal.json"),
        "{}",
      );

      const target = join(
        stagingRoot,
        "shell",
        "src-tauri",
        "resources",
        "engine",
        "drizzle",
      );

      mkdirSync(target, { recursive: true });
      writeFileSync(join(target, "README.md"), "placeholder");
      writeFileSync(join(target, "stale.sql"), "old");

      const staged = stageMigrations(stagingRoot);

      expect(staged.files).toBe(3);
      expect(existsSync(join(target, "0001_init.sql"))).toBe(true);
      expect(existsSync(join(target, "meta", "_journal.json"))).toBe(true);
      expect(existsSync(join(target, "stale.sql"))).toBe(false);
      expect(readFileSync(join(target, "README.md"), "utf8")).toBe(
        "placeholder",
      );
    } finally {
      rmSync(stagingRoot, { recursive: true, force: true });
    }
  });

  test("keeps the placeholder when engine/drizzle does not exist yet", () => {
    const stagingRoot = mkdtempSync(join(tmpdir(), "overture-stage-empty-"));

    try {
      const target = join(
        stagingRoot,
        "shell",
        "src-tauri",
        "resources",
        "engine",
        "drizzle",
      );

      mkdirSync(target, { recursive: true });
      writeFileSync(join(target, "README.md"), "placeholder");

      const staged = stageMigrations(stagingRoot);

      expect(staged.files).toBe(1);
      expect(existsSync(join(target, "README.md"))).toBe(true);
    } finally {
      rmSync(stagingRoot, { recursive: true, force: true });
    }
  });

  test("smoke test checks health with the token, the built UI, migrations, tray and a clean exit", () => {
    const script = read("scripts/packaged-smoke.ts");
    const engine = readFileSync(join(crate, "src", "engine.rs"), "utf8");
    const smoke = readFileSync(join(crate, "src", "smoke.rs"), "utf8");

    expect(script).toContain("--smoke-report");
    expect(script).toContain("authenticatedStatus");
    expect(script).toContain("unauthenticatedStatus");
    expect(script).toContain("uiStatus");
    expect(script).toContain("uiContentType");
    expect(script).toContain("text/html");
    expect(script).toContain("migrations");
    expect(script).toContain("tray");
    expect(script).toContain("survived the app exit");
    expect(engine).toContain("probe_ui");
    expect(engine).toContain("GET / HTTP/1.1");
    expect(smoke).toContain("ui_status");
    expect(smoke).toContain("ui_content_type");
  });

  test("builds the main window from the engine thread, never inside an event-loop callback", () => {
    const engine = readFileSync(join(crate, "src", "engine.rs"), "utf8");
    const window = readFileSync(join(crate, "src", "window.rs"), "utf8");

    // Windows WebView2 deadlocks when a window is built inside an event-loop handler (wry issue #583), which the
    // packaged smoke saw as "the window did not load the engine" after a 30 s channel timeout. The engine thread now
    // calls Tauri's dispatching builder directly, so the wrapper and its timeout must never come back.
    expect(engine).not.toContain("run_on_main_thread(");
    expect(window).not.toContain("run_on_main_thread(");
    expect(engine).toContain("crate::window::build_main(");
    expect(engine).not.toContain("WINDOW_LOAD_TIMEOUT");
  });

  test("the shell writes a smoke report from the packaged app", () => {
    const smoke = readFileSync(join(crate, "src", "smoke.rs"), "utf8");
    const lib = readFileSync(join(crate, "src", "lib.rs"), "utf8");

    expect(smoke).toContain("SmokeReport");
    expect(smoke).toContain("write_report");
    expect(smoke).toContain("--smoke-report=");
    expect(lib).toContain("report_path_from_arguments");
  });
});

describe("packaging workflows", () => {
  test("desktop-build builds both installers with tauri-action and runs the smoke test", () => {
    const desktop = read(".github/workflows/desktop-build.yml");
    const ci = read(".github/workflows/ci.yml");

    expect(desktop).toContain("tauri-apps/tauri-action@v0");
    expect(desktop).toContain("scripts/packaged-smoke.ts");
    expect(desktop).toContain("windows-latest");
    expect(desktop).toContain("macos-latest");
    expect(desktop).toContain("bundles: nsis");
    expect(desktop).toContain("bundles: dmg");
    expect(desktop).toMatch(/--bundles \$\{\{ matrix\.bundles \}\}/u);
    expect(desktop).toContain(
      "cargo test --manifest-path shell/src-tauri/Cargo.toml --release --lib",
    );
    // The Rust build is cached from the same pinned action everywhere, and only main/the nightly run may write it.
    expect(desktop).toContain(
      "Swatinem/rust-cache@d1527c8f67ef9af357290475d4af4b0fab8f12e0",
    );
    expect(desktop).toContain("workspaces: shell/src-tauri");
    expect(desktop).toContain("github.ref == 'refs/heads/main'");
    expect(desktop).toContain("workflow_call");
    expect(desktop).toContain("workflow_dispatch");
    expect(desktop).toContain("schedule");

    expect(ci).toContain("uses: ./.github/workflows/desktop-build.yml");
    expect(ci).toContain(
      "contains(github.event.pull_request.labels.*.name, 'desktop-build')",
    );
    // Both suites read the one plan the gate computed, so a delta can never be read differently by each job.
    expect(ci).toContain("scripts/e2e-ci.ts plan");
    expect(ci).toContain("fromJSON(needs.gate.outputs.e2e_matrix)");
    expect(ci).toContain("fromJSON(needs.gate.outputs.browser_matrix)");
    expect(ci).toContain("download-artifact@v4");
  });

  test("a tag release workflow produces updater metadata only when signing secrets exist", () => {
    const release = read(".github/workflows/release.yml");

    expect(release).toContain("tags:");
    expect(release).toContain("tauri-apps/tauri-action");
    expect(release).toContain("TAURI_SIGNING_PRIVATE_KEY");
    expect(release).toContain("includeUpdaterJson");
    expect(release).toContain("TAURI_UPDATER_PUBKEY");
    expect(release).not.toMatch(/dW50cnVzdGVkIGNvbW1lbnQ/u);
  });

  test("pins the Tauri CLI at the crate version and exposes the script", () => {
    const manifest = ManifestSchema.parse(JSON.parse(read("package.json")));

    expect(manifest.devDependencies?.["@tauri-apps/cli"]).toBe("2.13.0");
    expect(manifest.scripts?.tauri).toBe("tauri");
  });

  test("ignores generated sidecars and staged migrations but keeps the placeholder", () => {
    const ignore = read(".gitignore");

    expect(ignore).toContain("shell/src-tauri/binaries/");
    expect(ignore).toContain("shell/src-tauri/resources/engine/drizzle/*.sql");
    expect(ignore).toContain("shell/src-tauri/resources/engine/drizzle/meta/");
    expect(
      existsSync(join(crate, "resources", "engine", "drizzle", "README.md")),
    ).toBe(true);
  });
});
