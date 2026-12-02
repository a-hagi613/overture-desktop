/**
 * `bun run verify`'s unit check (`docs/SPEC.md` §20).
 *
 * `bun test` runs every discovered file in one process. Two Camoufox fixture suites in one process tear down each
 * other's browsers, so the local check failed while CI's gate (where the browser is absent and the suites skip)
 * stayed green. This mirrors CI instead: the fast suite in one process, then one `bun test` process per browser
 * fixture file, across a few lanes (CI runs the same files in parallel across shards).
 */

import { Glob } from "bun";
import { existsSync } from "node:fs";

import { buildReach } from "./e2e-ci.ts";

/** How the unit check splits the discovered files. */
export interface UnitPlan {
  /** Fast files that share one `bun test` process. */
  inProcess: string[];
  /** Fixture files that each get their own `bun test` process. */
  perFile: string[];
}

const testGlobs = [
  "tests/**/*.test.ts",
  "scripts/**/*.test.ts",
  "web/src/desktop/**/*.test.{ts,tsx}",
];

/**
 * Splits the fixture files into lanes that run concurrently; each lane still runs one file per process, one at a
 * time.
 * @param files The fixture files.
 * @param count How many lanes to use.
 * @returns One list per lane, with every file in exactly one lane.
 */
export function fixtureLanes(files: readonly string[], count: number) {
  const lanes = Math.max(1, Math.min(Math.trunc(count) || 1, files.length));

  if (files.length === 0) {
    return [];
  }

  return Array.from({ length: lanes }, (_, lane) =>
    files.filter((_file, index) => index % lanes === lane),
  );
}

/**
 * The command that runs one or more test files. The fixture suites drive a real browser, so on a machine without a
 * display they run under `xvfb-run`, the way the sharded `browser` job does.
 * @param files The files to run.
 * @param options The current display (undefined when there is none) and whether `xvfb-run` exists.
 * @returns The argv to spawn.
 */
export function bunTestCommand(
  files: readonly string[],
  options: { display: string | undefined; xvfb: boolean },
) {
  const command = [process.execPath, "test", ...files];

  if (options.display === undefined && options.xvfb) {
    return ["xvfb-run", "-a", ...command];
  }

  return command;
}

/**
 * Splits the discovered test files into the in-process suite and the per-file browser fixtures.
 * @param files Every test file the run discovered.
 * @param browserFiles Files that need the pinned Camoufox build (one process each).
 * @returns Both sorted lists, with every discovered file in exactly one of them.
 */
export function splitUnitTests(
  files: readonly string[],
  browserFiles: readonly string[],
): UnitPlan {
  const browser = new Set(browserFiles);

  return {
    inProcess: [...new Set(files)]
      .filter((file) => !browser.has(file))
      .toSorted((left, right) => left.localeCompare(right)),
    perFile: [...new Set(files)]
      .filter((file) => browser.has(file))
      .toSorted((left, right) => left.localeCompare(right)),
  };
}

function discoveredFiles() {
  const files: string[] = [];

  for (const pattern of testGlobs) {
    for (const file of new Glob(pattern).scanSync({ cwd: process.cwd() })) {
      files.push(file);
    }
  }

  return [...new Set(files)].toSorted((left, right) =>
    left.localeCompare(right),
  );
}

async function runBunTest(files: readonly string[]) {
  const child = Bun.spawn({
    cmd: bunTestCommand(files, {
      display: process.env["DISPLAY"],
      xvfb: existsSync("/usr/bin/xvfb-run"),
    }),
    stderr: "inherit",
    stdout: "inherit",
  });

  return child.exited;
}

/**
 * Runs one lane's fixture files one process at a time.
 * @param files The fixture files left to run.
 * @returns The first non-zero exit code, or zero when every file passed.
 */
async function runFixtures(files: readonly string[]): Promise<number> {
  const [file, ...rest] = files;

  if (file === undefined) {
    return 0;
  }

  const started = performance.now();
  const exitCode = await runBunTest([file]);

  if (exitCode !== 0) {
    return exitCode;
  }

  process.stdout.write(
    `unit: ${file} ok in ${((performance.now() - started) / 1000).toFixed(1)}s\n`,
  );

  return runFixtures(rest);
}

async function main() {
  const browserFiles = buildReach()
    .filter((reach) => reach.browser)
    .map((reach) => reach.file);

  const plan = splitUnitTests(discoveredFiles(), browserFiles);

  process.stdout.write(
    `unit: ${String(plan.inProcess.length)} fast file(s) in one process, ${String(plan.perFile.length)} fixture file(s) one process each\n`,
  );

  const fastExit = await runBunTest(plan.inProcess);

  if (fastExit !== 0) {
    return fastExit;
  }

  const lanes = fixtureLanes(
    plan.perFile,
    Number(process.env["OVERTURE_UNIT_LANES"] ?? 3),
  );

  const results = await Promise.all(
    lanes.map(async (lane) => await runFixtures(lane)),
  );

  return results.find((code) => code !== 0) ?? 0;
}

if (import.meta.main) {
  process.exitCode = await main();
}
