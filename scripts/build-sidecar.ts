/**
 * Builds the Bun engine sidecar for one target (`docs/SPEC.md` §4.1, §20).
 *
 * Tauri's `externalBin` expects `<name>-<target-triple>[.exe]` next to `tauri.conf.json`. This script stages that
 * file, and stages `engine/drizzle` as a bundled resource, before the Rust build reads the configuration. The
 * committed placeholder stays if a checkout has no migrations yet; the real engine needs `meta/_journal.json`.
 */

import {
  bunTargetFor,
  ENGINE_ENTRY,
  hostTriple,
  SIDECAR_BINARIES_DIRECTORY,
  sidecarBinaryRelativePath,
  SIDECAR_NAME,
} from "./sidecar-contract.ts";

import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  statSync,
} from "node:fs";
import { join, relative } from "node:path";

/** The resource directory the shell's config maps into `$RESOURCE/engine/drizzle`. */
const STAGED_MIGRATIONS = "shell/src-tauri/resources/engine/drizzle";

/** The resource directory the shell's config maps into `$RESOURCE/web`. */
export const STAGED_WEB_DIST = "shell/src-tauri/resources/web/dist";

/** The built UI Vite writes. */
export const WEB_DIST_SOURCE = "web/dist";

/** The placeholder that keeps the staged UI resource path valid before the first web build. */
const WEB_PLACEHOLDER = "README.md";

/** The placeholder that keeps the migrations resource path valid before P2 ships migrations. */
const MIGRATIONS_PLACEHOLDER = "README.md";

/** The compiled engine entry (`docs/SPEC.md` §4.1). */
const DEFAULT_ENTRY = ENGINE_ENTRY;

/**
 * Packages the compiled sidecar must resolve at runtime instead of embedding.
 *
 * `chromium-bidi` is an optional `playwright-core` dependency that is not installed; only the WebDriver-BiDi path
 * imports it, which Camoufox (Firefox over Juggler) never takes. Bun resolves every `require` in the bundle at
 * build time, so the two BiDi requires are marked external: the build succeeds, and a call that never happens is
 * the only thing that could fail. The Camoufox driver itself is bundled but imported lazily, so its data files are
 * read only when a submit opens a page, never while the engine boots (`engine/src/browser/lazy-driver.ts`).
 */
export const SIDECAR_EXTERNALS = ["chromium-bidi"] as const;

/**
 * The `bun build --compile` arguments for one sidecar.
 * @param options The entry, output path and Tauri target triple.
 * @returns The argv the build spawns.
 */
export function sidecarCompileArgs(options: {
  readonly entryPoint: string;
  readonly output: string;
  readonly triple: string;
}): string[] {
  return [
    "bun",
    "build",
    "--compile",
    "--minify",
    "--target",
    bunTargetFor(options.triple),
    "--no-compile-autoload-dotenv",
    "--no-compile-autoload-bunfig",
    ...SIDECAR_EXTERNALS.flatMap((name) => ["--external", name]),
    "--outfile",
    options.output,
    options.entryPoint,
  ];
}

/** A repository-relative path with the file count that was staged. */
export interface StagedFiles {
  readonly directory: string;
  readonly files: number;
}

/** The sidecar file the Rust build expects. */
export interface BuiltSidecar {
  readonly path: string;
  readonly bytes: number;
  readonly triple: string;
}

function flagValue(args: readonly string[], name: string): string | null {
  const index = args.indexOf(name);

  return index === -1 ? null : (args[index + 1] ?? null);
}

function repositoryRoot(): string {
  return join(import.meta.dir, "..");
}

/**
 * Copies `engine/drizzle` into the Tauri resource directory, keeping the committed placeholder.
 * @param root Repository root.
 * @returns The staged directory and how many files were copied.
 */
export function stageMigrations(root: string): StagedFiles {
  const source = join(root, "engine", "drizzle");
  const target = join(root, STAGED_MIGRATIONS);

  mkdirSync(target, { recursive: true });

  for (const entry of readdirSync(target)) {
    if (entry !== MIGRATIONS_PLACEHOLDER) {
      rmSync(join(target, entry), { recursive: true, force: true });
    }
  }

  if (!existsSync(source)) {
    return {
      directory: STAGED_MIGRATIONS,
      files: readdirSync(target).length,
    };
  }

  cpSync(source, target, { recursive: true });

  return {
    directory: STAGED_MIGRATIONS,
    files: readdirSync(target).length,
  };
}

/**
 * Builds the desktop UI (`@overture/web`) into `web/dist` with Vite (`docs/SPEC.md` §5).
 * @param root Repository root.
 */
export function buildWebUi(root: string): void {
  const result = Bun.spawnSync({
    cmd: ["bunx", "vite", "build", "--config", "web/vite.config.ts"],
    cwd: root,
    stdout: "pipe",
    stderr: "pipe",
  });

  if (result.exitCode !== 0) {
    const stderr = new TextDecoder().decode(result.stderr);

    throw new Error(`the web UI build failed:\n${stderr}`);
  }
}

/**
 * Copies `web/dist` into the Tauri resource directory the shell maps to `$RESOURCE/web`, keeping the committed
 * placeholder so the resource path stays valid in a checkout that has not built the UI yet.
 * @param root Repository root.
 * @returns The staged directory and how many top-level entries were copied.
 */
export function stageWebDist(root: string): StagedFiles {
  const source = join(root, WEB_DIST_SOURCE);
  const target = join(root, STAGED_WEB_DIST);

  mkdirSync(target, { recursive: true });

  for (const entry of readdirSync(target)) {
    if (entry !== WEB_PLACEHOLDER) {
      rmSync(join(target, entry), { recursive: true, force: true });
    }
  }

  if (!existsSync(source)) {
    return { directory: STAGED_WEB_DIST, files: readdirSync(target).length };
  }

  cpSync(source, target, { recursive: true });

  return { directory: STAGED_WEB_DIST, files: readdirSync(target).length };
}

/**
 * Compiles the engine entry (`engine/src/index.ts`) with Bun for one Tauri triple.
 * @param root Repository root.
 * @param triple The Tauri target triple.
 * @param entry Repository-relative entry point.
 * @returns The staged sidecar path, its size and the triple.
 */
export function buildSidecar(
  root: string,
  triple: string,
  entry: string,
): BuiltSidecar {
  const output = join(root, sidecarBinaryRelativePath(triple));
  const entryPoint = join(root, entry);

  mkdirSync(join(root, SIDECAR_BINARIES_DIRECTORY), { recursive: true });

  const result = Bun.spawnSync({
    cmd: sidecarCompileArgs({ entryPoint, output, triple }),
    cwd: root,
    stdout: "pipe",
    stderr: "pipe",
  });

  if (result.exitCode !== 0 || !existsSync(output)) {
    const stderr = new TextDecoder().decode(result.stderr);

    throw new Error(`bun build --compile failed for ${triple}:\n${stderr}`);
  }

  if (process.platform !== "win32") {
    chmodSync(output, 0o755);
  }

  return {
    path: relative(root, output),
    bytes: statSync(output).size,
    triple,
  };
}

function main(): void {
  const root = repositoryRoot();
  const args = process.argv.slice(2);

  // Tauri passes the resolved target triple to hooks, so a cross-compiled build names the sidecar for its target.
  const triple =
    flagValue(args, "--target") ??
    Bun.env["TAURI_ENV_TARGET_TRIPLE"] ??
    hostTriple(process.platform, process.arch);

  const entry = flagValue(args, "--entry") ?? DEFAULT_ENTRY;

  buildWebUi(root);

  const migrations = stageMigrations(root);
  const web = stageWebDist(root);
  const sidecar = buildSidecar(root, triple, entry);

  const summary = [
    `sidecar: ${SIDECAR_NAME} ${sidecar.triple}`,
    `  binary:     ${sidecar.path} (${String(sidecar.bytes)} bytes)`,
    `  resources:  ${migrations.directory} (${String(migrations.files)} files)`,
    `  web:        ${web.directory} (${String(web.files)} entries)`,
  ].join("\n");

  process.stdout.write(`${summary}\n`);
}

if (import.meta.main) {
  main();
}
