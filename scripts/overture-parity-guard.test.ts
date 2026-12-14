import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const GUARD = join(import.meta.dirname, "overture-parity-guard.ts");

const PAGE = "web/src/routes/page.tsx";
const COPY = "web/shared/copy.ts";
const ORIGINAL = "export const page = 1;\n";
const EDITED = "// desktop: owner-approved edit\nexport const page = 2;\n";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { force: true, recursive: true });
  }
});

const hash = (text: string) => createHash("sha256").update(text).digest("hex");

interface OwnerEdit {
  file: string;
  reason: string;
  sha256: string;
}

/**
 * Builds a throwaway repo with one copied route and one shared file, then runs the guard in it.
 * @param page The text of the copied route on disk.
 * @param ownerEdits The manifest's owner-approved edits.
 * @returns The guard's exit code and error output.
 */
function runGuard(page: string, ownerEdits: readonly OwnerEdit[]) {
  const root = mkdtempSync(join(tmpdir(), "parity-"));

  roots.push(root);

  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };

  write(PAGE, page);
  write(COPY, ORIGINAL);
  write(
    "scripts/overture-parity.json",
    JSON.stringify({
      _owner: "test",
      allow: {
        adapterTests: [],
        adapters: [],
        bootstrap: [],
        desktopOnly: [],
        omitted: [],
      },
      files: { [PAGE]: hash(ORIGINAL) },
      overture: "0f52307d",
      ownerEdits,
      shared: { [COPY]: hash(ORIGINAL) },
    }),
  );

  const run = Bun.spawnSync({ cmd: [process.execPath, GUARD], cwd: root });

  return { code: run.exitCode, errors: run.stderr.toString() };
}

const approved = { file: PAGE, reason: "test", sha256: hash(EDITED) };

describe("overture-parity guard: owner-approved edits", () => {
  test("an untouched copy passes with no owner edits", () => {
    expect(runGuard(ORIGINAL, []).code).toBe(0);
  });

  test("a listed edit with its new hash passes", () => {
    expect(runGuard(EDITED, [approved]).code).toBe(0);
  });

  test("a later change to a listed file still fails", () => {
    const run = runGuard(`${EDITED}export const more = 3;\n`, [approved]);

    expect(run.code).toBe(1);
    expect(run.errors).toContain(PAGE);
  });

  test("a listed file put back to the Overture copy fails until the entry goes", () => {
    expect(runGuard(ORIGINAL, [approved]).code).toBe(1);
  });

  test("an edit that carries no desktop comment fails", () => {
    const silent = "export const page = 2;\n";
    const run = runGuard(silent, [{ ...approved, sha256: hash(silent) }]);

    expect(run.code).toBe(1);
    expect(run.errors).toContain("desktop:");
  });

  test("an entry for a file that is not a copied file fails", () => {
    const run = runGuard(ORIGINAL, [{ ...approved, file: "web/src/routes" }]);

    expect(run.code).toBe(1);
    expect(run.errors).toContain("not a copied Overture file");
  });
});
