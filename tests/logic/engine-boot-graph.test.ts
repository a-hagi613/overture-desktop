/**
 * The engine's boot import graph (`docs/SPEC.md` §4.1, §10.3, §20).
 *
 * The compiled sidecar starts from `engine/src/index.ts`. `bun build --compile` embeds JavaScript but not the
 * Camoufox package's data files, so any *static* path from the entry to `camoufox` makes the packaged engine crash
 * before it answers health. The browser must stay behind the lazy loader, and the two packages it pulls in
 * (`camoufox`, `playwright-core`) must never be a static import of the boot graph.
 */

import { describe, expect, test } from "bun:test";
import { existsSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";

const REPO = join(import.meta.dirname, "..", "..");

const ENTRY = join(REPO, "engine", "src", "index.ts");

/** Packages that may only ever be imported dynamically (`engine/src/browser/lazy-driver.ts`). */
const LAZY_ONLY = ["camoufox", "playwright-core"] as const;

/** One static import an engine module makes. */
export interface StaticImport {
  readonly file: string;
  readonly specifier: string;
}

const transpiler = new Bun.Transpiler({ loader: "ts" });

/**
 * Resolves a relative or `@overture/shared` specifier to a file in the repository.
 * @param fromFile The importing file.
 * @param specifier The import specifier.
 * @returns The file it names, or null for a bare package.
 */
function resolveLocal(fromFile: string, specifier: string): string | null {
  const shared = "@overture/shared";

  let base: string | null = null;

  if (specifier.startsWith(".")) {
    base = join(dirname(fromFile), specifier);
  } else if (specifier === shared) {
    base = join(REPO, "shared", "src", "index.ts");
  } else if (specifier.startsWith(`${shared}/`)) {
    base = join(REPO, "shared", "src", specifier.slice(shared.length + 1));
  }

  if (base === null) {
    return null;
  }

  for (const candidate of [base, `${base}.ts`, join(base, "index.ts")]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) {
      return candidate;
    }
  }

  return null;
}

/**
 * Walks every module the entry imports statically, following relative and `@overture/shared` imports.
 * @returns The files reached and the bare packages they import.
 */
/**
 * Reads one level of the graph and finds what its modules import.
 * @param level The files to read.
 * @returns Their text, paired with each file's path.
 */
async function readLevel(
  level: readonly string[],
): Promise<readonly (readonly [string, string])[]> {
  return await Promise.all(
    level.map(async (file) => [file, await Bun.file(file).text()] as const),
  );
}

/**
 * Collects the modules the given files import statically, one level at a time.
 * @param frontier The files to read.
 * @param files Every file already seen, filled in as the walk goes.
 * @param packages Every bare package a boot module imports.
 * @returns Nothing; the two collections are the result.
 */
async function walk(
  frontier: readonly string[],
  files: Set<string>,
  packages: StaticImport[],
): Promise<void> {
  const batch = frontier.filter((file) => !files.has(file));

  if (batch.length === 0) {
    return;
  }

  for (const file of batch) {
    files.add(file);
  }

  const sources = await readLevel(batch);
  const next: string[] = [];

  for (const [file, source] of sources) {
    for (const entry of transpiler.scan(source).imports) {
      // Only a static import runs at boot; a dynamic import is the deliberate escape hatch.
      if (entry.kind !== "import-statement") {
        continue;
      }

      const local = resolveLocal(file, entry.path);

      if (local === null) {
        packages.push({ file: relative(REPO, file), specifier: entry.path });
      } else {
        next.push(local);
      }
    }
  }

  await walk(next, files, packages);
}

/**
 * Walks every module the entry imports statically, following relative and `@overture/shared` imports.
 * @returns The files reached and the bare packages they import.
 */
async function bootGraph(): Promise<{
  files: Set<string>;
  packages: StaticImport[];
}> {
  const files = new Set<string>();
  const packages: StaticImport[] = [];

  await walk([ENTRY], files, packages);

  return { files, packages };
}

describe("the engine's boot import graph", () => {
  test("keeps the browser packages out of the compiled sidecar's static graph", async () => {
    const { files, packages } = await bootGraph();

    const booted = [...files].map((file) => relative(REPO, file));

    // The lazy loader is the one path to the browser, and the driver it loads is not part of the boot graph.
    expect(booted).toContain(
      join("engine", "src", "browser", "lazy-driver.ts"),
    );
    expect(booted).not.toContain(
      join("engine", "src", "browser", "camoufox-driver.ts"),
    );

    for (const name of LAZY_ONLY) {
      expect(packages.filter((entry) => entry.specifier === name)).toEqual([]);
    }
  });
});
