/**
 * Delta and sharded E2E planning (`docs/SPEC.md` §20).
 *
 * Ported from Overture `0f52307d:scripts/e2e-ci.ts` and trimmed to this repository's layout (`tests/e2e/`,
 * `engine/`, `web/`, `server/`, `shared/`): the pair of Overture's generated reach map and its e2e-only job is
 * replaced by a graph built from the working tree on every run, and the same plan drives both the Playwright
 * `e2e` job and the Camoufox fixture `browser` job.
 *
 * A pull request runs only the suite files its changed files can reach through imports. A push to `main`, the
 * nightly run, the `high-risk` and `desktop-build` labels, a shared contract, a fixture, a global config, or a
 * changed file no test covers runs everything, so a delta can never hide a regression. Every selected file lands
 * in exactly one shard, and an empty selection still yields a runnable (no-op) matrix so `ci-ok` stays meaningful.
 *
 * Commands:
 *   bun run scripts/e2e-ci.ts plan [--base <ref>] [--labels <a,b>] [--shards N] [--out file] [--github-output file]
 *     [--timings tests/e2e/timings.json]
 *   bun run scripts/e2e-ci.ts shard --plan e2e-plan.json --suite e2e|browser --shard N [--runner bun|playwright]
 */

import { Glob } from "bun";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { z } from "zod";

const root = process.cwd();

const importPattern =
  /(?:from\s+|import\s*\(\s*|require\s*\(\s*|import\s+)["'](?<specifier>[^"']+)["']/gu;

const aliasRoots = {
  "@overture/engine": "engine/src",
  "@overture/server": "server/src",
  "@overture/shared": "shared/src",
  "@overture/web": "web/src",
} satisfies Record<string, string>;

/** A change to one of these can move any test, so the delta planner does not try to be clever about it. */
const alwaysFull = [
  /^\.github\//u,
  /(?:^|\/)package\.json$/u,
  /^bun\.lock$/u,
  /^bunfig\.toml$/u,
  /^tsconfig\.json$/u,
  /^fixtures\//u,
  /^shared\//u,
  /^tests\/e2e\/playwright\.config\.ts$/u,
  /^scripts\/e2e-ci\.ts$/u,
  /^web\/(?:index\.html|vite\.config\.[cm]?[jt]s)$/u,
];

/** Documentation and repository hygiene never change what the suites observe. */
const ignored = [
  /^docs\//u,
  /\.md$/u,
  /^LICENSE$/u,
  /^\.gitignore$/u,
  /^\.gitleaks\.toml$/u,
  /^skills-lock\.json$/u,
  /^\.agents\//u,
  /^\.githooks\//u,
];

/** Changes here run in the gate or another job; neither suite loads them. */
const knownOutsideSuites = [
  /^server\//u,
  /^shell\//u,
  /^scripts\//u,
  /^tools\//u,
  /^tests\//u,
  /^\./u,
];

/** Shard caps per suite: UI specs are heavier to start up, fixture files are many and each ~2 minutes. */
const MAX_SHARDS = { browser: 8, e2e: 4 } as const;

/** A suite file needs the pinned Camoufox build when it, or anything it imports, checks for that build. */
const browserMarker = "camoufoxBuildInstalled";

const graphGlobs = [
  "engine/**/*.ts",
  "server/**/*.ts",
  "shared/**/*.ts",
  "tests/**/*.ts",
  "web/**/*.ts",
  "web/**/*.tsx",
];

export type Runner = "bun" | "playwright";

export type SuiteName = "e2e" | "browser";

export interface Reach {
  /** The suite file itself. */
  file: string;
  /** How the file runs: the Playwright runner or `bun test`. */
  runner: Runner;
  /** Whether it needs the pinned Camoufox build, which makes it part of the fixture suite. */
  browser: boolean;
  /** Every local file it imports, directly or transitively. */
  modules: string[];
}

export interface Shard {
  shard: number;
  /** The measured seconds this shard's files take together (0 when no timings are recorded). */
  load: number;
  files: string[];
}

export interface SuitePlan {
  selected: string[];
  shards: Shard[];
}

export interface Plan {
  version: 1;
  full: boolean;
  reason: string;
  suites: Record<SuiteName, SuitePlan>;
}

export interface PlanInput {
  changed: readonly string[];
  isMain: boolean;
  labels?: readonly string[] | undefined;
  reaches: readonly Reach[];
  /** Every file some test (the gate's `bun test` run or a suite) imports. */
  known: readonly string[];
  shardCount?: number | undefined;
  /** Recorded seconds per test file (`tests/e2e/timings.json`); unknown files weigh the median. */
  seconds?: Readonly<Record<string, number>> | undefined;
}

/**
 * Splits a comma-separated label list from the workflow, trimming and lowercasing each name.
 * @param value The label names, for example `bug, high-risk`.
 * @returns The normalized labels, without empty entries.
 */
export function parseLabels(value: string) {
  return value
    .split(",")
    .map((label) => label.trim().toLowerCase())
    .filter((label) => label.length > 0);
}

/**
 * Whether a pull request carries a label that forces the full suite (`high-risk`, and `desktop-build` because a
 * milestone build must prove the whole product).
 * @param labels The pull request labels.
 * @returns True when the full suite must run.
 */
export function hasFullRunLabel(labels: readonly string[]) {
  return labels.some(
    (label) => label === "high-risk" || label === "desktop-build",
  );
}

/**
 * Whether a changed path never affects the suites.
 * @param file A repository-relative path.
 * @returns True for documentation and repository hygiene.
 */
export function isIgnored(file: string) {
  return ignored.some((pattern) => pattern.test(file));
}

/**
 * Whether a changed path forces the full suite.
 * @param file A repository-relative path.
 * @returns True for global config, fixtures and shared contracts.
 */
export function isAlwaysFull(file: string) {
  return alwaysFull.some((pattern) => pattern.test(file));
}

function isKnownOutsideSuite(file: string) {
  return knownOutsideSuites.some((pattern) => pattern.test(file));
}

function textOf(file: string) {
  return readFileSync(join(root, file), "utf8");
}

function localSpecifiers(file: string) {
  const found: string[] = [];

  for (const match of textOf(file).matchAll(importPattern)) {
    const specifier = match.groups?.["specifier"];

    if (specifier !== undefined) {
      found.push(specifier);
    }
  }

  return found;
}

function aliasBase(specifier: string) {
  for (const [alias, directory] of Object.entries(aliasRoots)) {
    if (specifier === alias) {
      return `${directory}/index`;
    }

    if (specifier.startsWith(`${alias}/`)) {
      return `${directory}/${specifier.slice(alias.length + 1)}`;
    }
  }

  return null;
}

function resolveSpecifier(
  fromFile: string,
  specifier: string,
  files: Set<string>,
) {
  const base = specifier.startsWith(".")
    ? normalize(join(dirname(fromFile), specifier))
    : aliasBase(specifier);

  if (base === null) {
    return null;
  }

  for (const candidate of [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}/index.ts`,
  ]) {
    if (files.has(candidate)) {
      return candidate;
    }
  }

  return null;
}

function listGraphFiles() {
  const files: string[] = [];

  for (const pattern of graphGlobs) {
    for (const file of new Glob(pattern).scanSync({ cwd: root })) {
      files.push(file);
    }
  }

  return [...new Set(files)].toSorted((left, right) =>
    left.localeCompare(right),
  );
}

function buildGraph(files: readonly string[]) {
  const known = new Set(files);
  const graph = new Map<string, string[]>();

  for (const file of files) {
    const dependencies: string[] = [];

    for (const specifier of localSpecifiers(file)) {
      const resolved = resolveSpecifier(file, specifier, known);

      if (resolved !== null) {
        dependencies.push(resolved);
      }
    }

    graph.set(file, dependencies);
  }

  return graph;
}

function closureFrom(graph: Map<string, string[]>, roots: readonly string[]) {
  const seen = new Set<string>();
  const pending = [...roots];

  while (pending.length > 0) {
    const file = pending.pop();

    if (file === undefined || seen.has(file)) {
      continue;
    }

    seen.add(file);

    for (const dependency of graph.get(file) ?? []) {
      pending.push(dependency);
    }
  }

  return seen;
}

function playwrightSpecPaths() {
  return [
    ...new Glob("tests/e2e/**/*.e2e.ts").scanSync({ cwd: root }),
  ].toSorted((left, right) => left.localeCompare(right));
}

function logicTestPaths() {
  return [
    ...new Glob("tests/logic/**/*.test.ts").scanSync({ cwd: root }),
  ].toSorted((left, right) => left.localeCompare(right));
}

/**
 * Builds the import graph and describes every suite file: which runner it uses, whether it needs the pinned
 * browser, and every local file it reaches.
 * @returns One entry per Playwright spec and per Camoufox-backed logic test.
 */
export function buildReach(): Reach[] {
  const files = listGraphFiles();
  const graph = buildGraph(files);
  const texts = new Map<string, string>();

  const text = (file: string) => {
    let body = texts.get(file);

    if (body === undefined) {
      body = textOf(file);
      texts.set(file, body);
    }

    return body;
  };

  return [...playwrightSpecPaths(), ...logicTestPaths()].flatMap((file) => {
    const modules = [...closureFrom(graph, [file])]
      .filter((module) => module !== file)
      .toSorted((left, right) => left.localeCompare(right));

    // The shared portal-family helper holds the guard, so a family suite only shows the marker one import away.
    // Only test-side helpers count: importing `engine/src/browser` does not mean a test launches the browser.
    const browser = [
      file,
      ...modules.filter((module) => module.startsWith("tests/")),
    ].some((module) => text(module).includes(browserMarker));

    const reach = {
      browser,
      file,
      modules,
      runner: file.endsWith(".e2e.ts") ? "playwright" : "bun",
    } satisfies Reach;

    // A logic test that neither needs the browser nor is a Playwright spec runs in the gate's `bun test`, not here.
    if (reach.runner === "bun" && !reach.browser) {
      return [];
    }

    return [reach];
  });
}

/**
 * Every file some test reaches: the gate's `bun test` files plus both suites. A change covered here cannot hide
 * behind a shard that did not run, because another job already exercises it.
 * @returns Repository-relative paths.
 */
export function buildCoverage(): string[] {
  const files = listGraphFiles();
  const graph = buildGraph(files);

  const roots = [
    ...new Glob("tests/**/*.test.ts").scanSync({ cwd: root }),
    ...playwrightSpecPaths(),
  ];

  return [...closureFrom(graph, [...new Set(roots)])].toSorted((left, right) =>
    left.localeCompare(right),
  );
}

/**
 * Splits files into shards by recorded duration (longest first into the least loaded shard), with the file name as a
 * stable tie-break, so the same input and timings always produce the same shards and every file lands in exactly
 * one. Without timings every file weighs the same and this is the old round-robin balance.
 * @param files The selected files.
 * @param count The requested shard count.
 * @param seconds Recorded seconds per file; unknown files weigh the median of the known ones.
 * @returns Non-empty shards in shard order, each with its measured load.
 */
export function assignShards(
  files: readonly string[],
  count: number,
  seconds: Readonly<Record<string, number>> = {},
): Shard[] {
  if (files.length === 0) {
    return [];
  }

  const size = Math.max(1, Math.min(Math.trunc(count) || 1, files.length));

  const known = Object.values(seconds)
    .filter((value) => value > 0)
    .toSorted((a, b) => a - b);

  const fallback = known[Math.floor(known.length / 2)] ?? 1;

  const weight = (file: string) => seconds[file] ?? fallback;

  const buckets: Shard[] = Array.from({ length: size }, (_, index) => ({
    shard: index + 1,
    load: 0,
    files: [],
  }));

  const ordered = [...files].toSorted(
    (left, right) => weight(right) - weight(left) || left.localeCompare(right),
  );

  for (const file of ordered) {
    let best = 0;

    for (let index = 1; index < buckets.length; index += 1) {
      const bucket = buckets[index];
      const leader = buckets[best];

      if (
        bucket !== undefined &&
        leader !== undefined &&
        bucket.load < leader.load
      ) {
        best = index;
      }
    }

    const target = buckets[best];

    if (target !== undefined) {
      target.files.push(file);
      target.load += weight(file);
    }
  }

  const shards: Shard[] = [];

  for (const bucket of buckets) {
    if (bucket.files.length === 0) {
      continue;
    }

    shards.push({
      shard: bucket.shard,
      load: Math.round(bucket.load * 10) / 10,
      files: bucket.files.toSorted((left, right) => left.localeCompare(right)),
    });
  }

  return shards;
}

/**
 * Builds the matrix for one suite. An empty selection still emits shard 1 so the job runs a real no-op and reports
 * success instead of a skipped job that `ci-ok` cannot tell apart from a missing one.
 * @param suite A planned suite.
 * @returns The GitHub Actions matrix.
 */
export function matrixFor(suite: SuitePlan) {
  const shards =
    suite.shards.length > 0 ? suite.shards : [{ files: [], shard: 1 }];

  return { include: shards.map((shard) => ({ shard: shard.shard })) };
}

function shardCountFor(
  suite: SuiteName,
  files: readonly string[],
  requested: number | undefined,
) {
  if (requested !== undefined) {
    return requested;
  }

  return Math.min(MAX_SHARDS[suite], files.length);
}

function selectionReason(input: {
  byLabel: boolean;
  byMain: boolean;
  byRule: boolean;
  byUnknown: boolean;
  touched: number;
  selected: number;
  total: number;
}) {
  if (input.byLabel) {
    return "a full-run label runs the full suite";
  }

  if (input.byMain) {
    return "a push to main runs the full suite";
  }

  if (input.touched === 0) {
    return "the diff touches only documentation or repository hygiene, so no e2e file runs";
  }

  if (input.byRule) {
    return "the diff touches a global config, a fixture or shared contracts, so it runs everything";
  }

  if (input.byUnknown) {
    return "the diff reaches a file no test covers, so it runs everything";
  }

  return `${String(input.selected)} of ${String(input.total)} suite files are reachable from the diff`;
}

/**
 * Computes the delta plan for both suites.
 * @param input The changed files, the trigger flags and the graph.
 * @returns The plan, with each selected file in exactly one shard.
 */
export function computePlan(input: PlanInput): Plan {
  const labels = input.labels ?? [];
  const touched = input.changed.filter((file) => !isIgnored(file));
  const reachesFiles = new Set(input.reaches.map((reach) => reach.file));
  const covered = new Set(input.known);

  const isKnown = (file: string) =>
    reachesFiles.has(file) ||
    covered.has(file) ||
    isKnownOutsideSuite(file) ||
    file.startsWith("web/");

  const byLabel = hasFullRunLabel(labels);
  const byMain = input.isMain;
  const byRule = touched.some((file) => isAlwaysFull(file));

  const byUnknown =
    !byLabel && !byMain && !touched.every((file) => isKnown(file));

  const full = byLabel || byMain || byRule || byUnknown;

  const selected: Record<SuiteName, string[]> = { browser: [], e2e: [] };

  for (const reach of input.reaches) {
    const suite: SuiteName = reach.browser ? "browser" : "e2e";

    const hit =
      full ||
      touched.some(
        (file) =>
          file === reach.file ||
          reach.modules.includes(file) ||
          (file.startsWith("web/") && suite === "e2e"),
      );

    if (hit) {
      selected[suite].push(reach.file);
    }
  }

  const planSuite = (suite: SuiteName): SuitePlan => {
    const files = selected[suite].toSorted((left, right) =>
      left.localeCompare(right),
    );

    return {
      selected: files,
      shards: assignShards(
        files,
        shardCountFor(suite, files, input.shardCount),
        input.seconds ?? {},
      ),
    };
  };

  const suites = { browser: planSuite("browser"), e2e: planSuite("e2e") };
  const total = input.reaches.length;

  const selectedCount =
    suites.e2e.selected.length + suites.browser.selected.length;

  return {
    full,
    reason: selectionReason({
      byLabel,
      byMain,
      byRule,
      byUnknown,
      selected: selectedCount,
      total,
      touched: touched.length,
    }),
    suites,
    version: 1,
  };
}

function flagValue(name: string) {
  const position = process.argv.indexOf(name);

  if (position === -1) {
    return null;
  }

  return process.argv[position + 1] ?? null;
}

function localPath(path: string) {
  return path.startsWith("/") ? path : join(root, path);
}

function changedFiles(base: string) {
  const child = Bun.spawnSync({
    cmd: ["git", "diff", "--name-only", "--no-renames", `${base}...HEAD`],
    cwd: root,
  });

  if (child.exitCode !== 0) {
    throw new Error(
      `git diff against ${base} failed: ${child.stderr.toString()}`,
    );
  }

  return child.stdout
    .toString()
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

function appendOutputs(planBody: Plan, path: string) {
  const lines = [
    `e2e_selected=${String(planBody.suites.e2e.selected.length)}`,
    `browser_selected=${String(planBody.suites.browser.selected.length)}`,
    `e2e_matrix=${JSON.stringify(matrixFor(planBody.suites.e2e))}`,
    `browser_matrix=${JSON.stringify(matrixFor(planBody.suites.browser))}`,
  ];

  writeFileSync(path, `${lines.join("\n")}\n`, { flag: "a" });
}

/**
 * Reads the recorded durations the shard balance uses.
 * @param path The timings file, relative to the repository root unless absolute.
 * @returns Seconds per repository-relative test file; empty when the file is absent.
 */
export function readTimings(path: string): Record<string, number> {
  const file = localPath(path);

  if (!existsSync(file)) {
    return {};
  }

  const raw: unknown = JSON.parse(readFileSync(file, "utf8"));
  const body = timingsSchema.parse(raw);

  return body.seconds;
}

function planCommand() {
  const base = flagValue("--base");
  const labels = parseLabels(flagValue("--labels") ?? "");
  const requestedShards = flagValue("--shards");
  const output = flagValue("--out") ?? "e2e-plan.json";
  const githubOutput = flagValue("--github-output");
  const timings = flagValue("--timings") ?? "tests/e2e/timings.json";
  const changed = base === null ? [] : changedFiles(base);

  const planBody = computePlan({
    changed,
    isMain: base === null,
    labels,
    known: buildCoverage(),
    reaches: buildReach(),
    shardCount: requestedShards === null ? undefined : Number(requestedShards),
    seconds: readTimings(timings),
  });

  writeFileSync(localPath(output), `${JSON.stringify(planBody, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(planBody, null, 2)}\n`);
  process.stdout.write(
    `plan: e2e ${String(planBody.suites.e2e.selected.length)} file(s) in ${String(planBody.suites.e2e.shards.length)} shard(s), browser ${String(planBody.suites.browser.selected.length)} file(s) in ${String(planBody.suites.browser.shards.length)} shard(s); ${planBody.reason}\n`,
  );

  if (githubOutput !== null) {
    appendOutputs(planBody, githubOutput);
  }
}

const timingsSchema = z.object({
  version: z.literal(1),
  seconds: z.record(z.string(), z.number()),
});

const shardSchema = z.object({
  files: z.array(z.string()),
  load: z.number(),
  shard: z.number(),
});

const suiteSchema = z.object({
  selected: z.array(z.string()),
  shards: z.array(shardSchema),
});

const planSchema = z.object({
  full: z.boolean(),
  reason: z.string(),
  suites: z.object({ browser: suiteSchema, e2e: suiteSchema }),
  version: z.literal(1),
});

function readPlan(path: string): Plan {
  const file = localPath(path);

  if (!existsSync(file)) {
    throw new Error(`no plan at ${path}; run the plan command first`);
  }

  const raw: unknown = JSON.parse(readFileSync(file, "utf8"));

  return planSchema.parse(raw);
}

function shardCommand() {
  const planBody = readPlan(flagValue("--plan") ?? "e2e-plan.json");
  const suite = flagValue("--suite") ?? "e2e";
  const shardNumber = Number(flagValue("--shard") ?? "1");
  const runner = flagValue("--runner");

  if (suite !== "e2e" && suite !== "browser") {
    throw new Error(`unknown suite: ${suite}`);
  }

  if (runner !== null && runner !== "bun" && runner !== "playwright") {
    throw new Error(`unknown runner: ${runner}`);
  }

  const suitePlan = planBody.suites[suite];

  if (suitePlan.shards.length === 0) {
    // An empty selection still runs one no-op shard; it has no files to print.
    return;
  }

  const shard = suitePlan.shards.find((entry) => entry.shard === shardNumber);

  if (shard === undefined) {
    throw new Error(`the ${suite} plan has no shard ${String(shardNumber)}`);
  }

  const files = shard.files.filter(
    (file) =>
      runner === null ||
      (file.endsWith(".e2e.ts") ? "playwright" : "bun") === runner,
  );

  process.stdout.write(files.join(" "));
}

if (import.meta.main) {
  const command = process.argv.at(2);

  switch (command) {
    case "plan": {
      planCommand();
      break;
    }

    case "shard": {
      shardCommand();
      break;
    }

    default: {
      throw new Error("usage: bun run scripts/e2e-ci.ts <plan|shard> [flags]");
    }
  }
}
