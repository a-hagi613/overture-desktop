import { describe, expect, test } from "bun:test";

import { Glob } from "bun";

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  assignShards,
  buildCoverage,
  buildReach,
  computePlan,
  hasFullRunLabel,
  matrixFor,
  parseLabels,
  readTimings,
} from "./e2e-ci.ts";
import type { PlanInput, Reach } from "./e2e-ci.ts";

/**
 * The delta planner's contract (`docs/SPEC.md` §20, `AGENTS.md`): a pull request runs only the suites its changed
 * files can reach, while a push to main, the nightly run, the `high-risk`/`desktop-build` labels, shared contracts
 * and anything the graph cannot classify run everything. Every selected file lands in exactly one shard.
 */

const reaches: readonly Reach[] = [
  {
    browser: false,
    file: "tests/e2e/onboarding-settings.e2e.ts",
    modules: ["shared/src/facts.ts", "web/src/routes/onboarding.tsx"],
    runner: "playwright",
  },
  {
    browser: false,
    file: "tests/e2e/review-board.e2e.ts",
    modules: ["engine/src/core/answers-hash.ts", "shared/src/application.ts"],
    runner: "playwright",
  },
  {
    browser: true,
    file: "tests/e2e/greenhouse-fixture.e2e.ts",
    modules: [
      "engine/src/ats/greenhouse/adapter.ts",
      "engine/src/browser/index.ts",
    ],
    runner: "playwright",
  },
  {
    browser: true,
    file: "tests/logic/greenhouse-filler.test.ts",
    modules: ["engine/src/ats/greenhouse/adapter.ts"],
    runner: "bun",
  },
];

const known = [
  ...reaches.flatMap((reach) => [reach.file, ...reach.modules]),
  "engine/src/core/crypto.ts",
  "tests/logic/engine-crypto.test.ts",
];

function plan(changed: readonly string[], extra: Partial<PlanInput> = {}) {
  return computePlan({ changed, isMain: false, known, reaches, ...extra });
}

test("parseLabels trims, lowercases and drops empty label names", () => {
  expect(
    parseLabels(" high-risk, Desktop-Build ,, enhancement "),
  ).toStrictEqual(["high-risk", "desktop-build", "enhancement"]);
});

test("hasFullRunLabel matches the full-run labels by their exact names", () => {
  expect(hasFullRunLabel(parseLabels("bug,high-risk"))).toBe(true);
  expect(hasFullRunLabel(parseLabels("desktop-build"))).toBe(true);
  expect(hasFullRunLabel(parseLabels("high-risk-ui"))).toBe(false);
});

test("a change to a shared engine module selects only the suites that import it", () => {
  const result = plan(["engine/src/ats/greenhouse/adapter.ts"]);

  expect(result.full).toBe(false);
  expect(result.suites.e2e.selected).toStrictEqual([]);
  expect(result.suites.browser.selected).toStrictEqual([
    "tests/e2e/greenhouse-fixture.e2e.ts",
    "tests/logic/greenhouse-filler.test.ts",
  ]);
});

test("a change to the browser driver selects the browser suite only", () => {
  const result = plan(["engine/src/browser/index.ts"]);

  expect(result.suites.e2e.selected).toStrictEqual([]);
  expect(result.suites.browser.selected).toStrictEqual([
    "tests/e2e/greenhouse-fixture.e2e.ts",
  ]);
});

test("a change to an imported engine module selects the one spec that imports it", () => {
  const result = plan(["engine/src/core/answers-hash.ts"]);

  expect(result.suites.e2e.selected).toStrictEqual([
    "tests/e2e/review-board.e2e.ts",
  ]);
  expect(result.suites.browser.selected).toStrictEqual([]);
});

test("a change to the web app selects every UI spec, not the fixture suite", () => {
  const result = plan(["web/src/routes/onboarding.tsx"]);

  expect(result.suites.e2e.selected).toStrictEqual([
    "tests/e2e/onboarding-settings.e2e.ts",
    "tests/e2e/review-board.e2e.ts",
  ]);
  expect(result.suites.browser.selected).toStrictEqual([]);
});

test("a changed suite file runs itself", () => {
  const result = plan(["tests/logic/greenhouse-filler.test.ts"]);

  expect(result.suites.browser.selected).toStrictEqual([
    "tests/logic/greenhouse-filler.test.ts",
  ]);
});

test("the high-risk label runs the full suite", () => {
  const result = plan(["engine/src/core/answers-hash.ts"], {
    labels: parseLabels("bug,high-risk"),
  });

  expect(result.full).toBe(true);
  expect(result.suites.e2e.selected).toStrictEqual([
    "tests/e2e/onboarding-settings.e2e.ts",
    "tests/e2e/review-board.e2e.ts",
  ]);
  expect(result.suites.browser.selected).toStrictEqual([
    "tests/e2e/greenhouse-fixture.e2e.ts",
    "tests/logic/greenhouse-filler.test.ts",
  ]);
});

test("the desktop-build label runs the full suite before a milestone merge", () => {
  const result = plan(["docs/SPEC.md"], {
    labels: parseLabels("desktop-build"),
  });

  expect(result.full).toBe(true);
  expect(result.suites.e2e.selected).toHaveLength(2);
  expect(result.suites.browser.selected).toHaveLength(2);
});

test("a push to main runs everything", () => {
  const result = plan(["docs/SPEC.md"], { isMain: true });

  expect(result.full).toBe(true);
  expect(
    result.suites.e2e.shards.flatMap((shard) => shard.files),
  ).toStrictEqual([
    "tests/e2e/onboarding-settings.e2e.ts",
    "tests/e2e/review-board.e2e.ts",
  ]);
});

test("a workflow change is always full", () => {
  const result = plan([".github/workflows/ci.yml"]);

  expect(result.full).toBe(true);
  expect(result.suites.browser.selected).toHaveLength(2);
  expect(result.reason).toContain("global config");
});

test("a fixture change is always full", () => {
  const result = plan(["fixtures/greenhouse/application.html"]);

  expect(result.full).toBe(true);
});

test("a shared contract change is always full", () => {
  const result = plan(["shared/src/server-api.ts"]);

  expect(result.full).toBe(true);
});

test("a docs-only change selects nothing and still reports success", () => {
  const result = plan(["docs/SPEC.md", "README.md"]);

  expect(result.full).toBe(false);
  expect(result.suites.e2e.selected).toStrictEqual([]);
  expect(result.suites.browser.selected).toStrictEqual([]);
  expect(result.suites.e2e.shards).toStrictEqual([]);
  expect(result.suites.browser.shards).toStrictEqual([]);
  expect(result.reason).toContain("documentation");
});

test("a logic-test-only change selects no e2e suite because the gate already runs it", () => {
  const result = plan(["tests/logic/engine-crypto.test.ts"]);

  expect(result.full).toBe(false);
  expect(result.suites.e2e.selected).toStrictEqual([]);
  expect(result.suites.browser.selected).toStrictEqual([]);
});

test("an engine file no test reaches forces the full run", () => {
  const result = plan(["engine/src/db/recovery.ts"]);

  expect(result.full).toBe(true);
  expect(result.suites.e2e.selected).toHaveLength(2);
  expect(result.reason).toContain("no test covers");
});

test("assignShards is stable, complete and puts each file in exactly one shard", () => {
  const files = [
    "tests/e2e/a.e2e.ts",
    "tests/e2e/b.e2e.ts",
    "tests/e2e/c.e2e.ts",
    "tests/e2e/d.e2e.ts",
    "tests/e2e/e.e2e.ts",
  ];

  const first = assignShards(files, 3);
  const second = assignShards(files.toReversed(), 3);
  const placed = first.flatMap((shard) => shard.files);

  expect(second).toStrictEqual(first);
  expect(placed.toSorted()).toStrictEqual(files);
  expect(new Set(placed).size).toBe(files.length);
  expect(first.map((shard) => shard.shard)).toStrictEqual([1, 2, 3]);
  expect(first.every((shard) => shard.files.length > 0)).toBe(true);
});

test("the plan's shards cover exactly the selected files", () => {
  const result = plan(["engine/src/ats/greenhouse/adapter.ts"]);

  expect(
    result.suites.browser.shards.flatMap((shard) => shard.files),
  ).toStrictEqual(result.suites.browser.selected);
});

test("weighs shards by the recorded duration so a slow file is not stacked behind another", () => {
  const seconds = {
    "a.test.ts": 100,
    "b.test.ts": 60,
    "c.test.ts": 60,
    "d.test.ts": 40,
  };

  const shards = assignShards(Object.keys(seconds), 2, seconds);

  expect(shards.map((shard) => shard.load)).toStrictEqual([140, 120]);
  expect(shards.map((shard) => shard.files)).toStrictEqual([
    ["a.test.ts", "d.test.ts"],
    ["b.test.ts", "c.test.ts"],
  ]);
});

test("gives a file heavier than everything else its own shard", () => {
  const seconds = {
    "heavy.test.ts": 500,
    "small-a.test.ts": 60,
    "small-b.test.ts": 60,
    "small-c.test.ts": 60,
    "small-d.test.ts": 60,
  };

  const shards = assignShards(Object.keys(seconds), 2, seconds);

  expect(shards[0]?.files).toStrictEqual(["heavy.test.ts"]);
  expect(shards[0]?.load).toBe(500);
  expect(shards[1]?.load).toBe(240);
});

test("weighs an unrecorded file as the median of the recorded ones", () => {
  const seconds = { "a.test.ts": 10, "b.test.ts": 20, "c.test.ts": 30 };

  const shards = assignShards(
    ["a.test.ts", "b.test.ts", "c.test.ts", "new.test.ts"],
    2,
    seconds,
  );

  expect(shards.map((shard) => shard.load)).toStrictEqual([40, 40]);
  expect(shards[1]?.files).toStrictEqual(["b.test.ts", "new.test.ts"]);
});

test("is stable and complete with weights", () => {
  const seconds = { "a.test.ts": 90, "b.test.ts": 10, "c.test.ts": 40 };

  const first = assignShards(
    ["a.test.ts", "b.test.ts", "c.test.ts"],
    2,
    seconds,
  );

  const second = assignShards(
    ["c.test.ts", "a.test.ts", "b.test.ts"],
    2,
    seconds,
  );

  const placed = first.flatMap((shard) => shard.files);

  expect(second).toStrictEqual(first);
  expect(placed.toSorted()).toStrictEqual([
    "a.test.ts",
    "b.test.ts",
    "c.test.ts",
  ]);
  expect(new Set(placed).size).toBe(3);
});

test("readTimings returns the recorded seconds and tolerates a missing file", () => {
  const directory = mkdtempSync(join(tmpdir(), "overture-timings-"));
  const path = join(directory, "timings.json");

  writeFileSync(
    path,
    JSON.stringify({ version: 1, seconds: { "a.test.ts": 12.5 } }),
  );

  try {
    expect(readTimings(path)).toStrictEqual({ "a.test.ts": 12.5 });
    expect(readTimings(join(directory, "missing.json"))).toStrictEqual({});
  } finally {
    rmSync(directory, { force: true, recursive: true });
  }
});

test("an explicit shard count applies to both suites", () => {
  const result = plan([".github/workflows/ci.yml"], { shardCount: 1 });

  expect(result.suites.e2e.shards).toHaveLength(1);
  expect(result.suites.browser.shards).toHaveLength(1);
});

test("an empty selection still yields a runnable matrix", () => {
  const result = plan(["docs/SPEC.md"]);

  expect(matrixFor(result.suites.e2e)).toStrictEqual({
    include: [{ shard: 1 }],
  });
  expect(matrixFor(result.suites.browser)).toStrictEqual({
    include: [{ shard: 1 }],
  });
});

test("each suite caps its shard count, with the fixture suite allowed more", () => {
  const many = Array.from({ length: 12 }, (_, index): Reach => ({
    browser: true,
    file: `tests/logic/family-${String(index)}.test.ts`,
    modules: [],
    runner: "bun",
  }));

  const result = computePlan({
    changed: [".github/workflows/ci.yml"],
    isMain: false,
    known: [],
    reaches: many,
  });

  expect(result.suites.browser.shards).toHaveLength(8);
  expect(
    result.suites.browser.shards.flatMap((shard) => shard.files),
  ).toHaveLength(12);
});

test("a non-empty selection yields one matrix entry per shard", () => {
  const result = plan([".github/workflows/ci.yml"], { shardCount: 2 });

  expect(matrixFor(result.suites.e2e).include).toStrictEqual([
    { shard: 1 },
    { shard: 2 },
  ]);
});

function runShard(args: readonly string[]) {
  const child = Bun.spawnSync({
    cmd: [process.execPath, "scripts/e2e-ci.ts", "shard", ...args],
    cwd: join(import.meta.dir, ".."),
  });

  expect(child.exitCode).toBe(0);

  return child.stdout.toString();
}

describe("the shard command", () => {
  test("prints exactly this shard's files and can filter by runner", () => {
    const directory = mkdtempSync(join(tmpdir(), "overture-e2e-plan-"));
    const planPath = join(directory, "plan.json");

    writeFileSync(
      planPath,
      JSON.stringify({
        full: false,
        reason: "test fixture",
        suites: {
          browser: {
            selected: [
              "tests/e2e/greenhouse-fixture.e2e.ts",
              "tests/logic/greenhouse-filler.test.ts",
            ],
            shards: [
              {
                load: 0,
                shard: 1,
                files: [
                  "tests/e2e/greenhouse-fixture.e2e.ts",
                  "tests/logic/greenhouse-filler.test.ts",
                ],
              },
            ],
          },
          e2e: { selected: [], shards: [] },
        },
        version: 1,
      }),
    );

    try {
      expect(
        runShard(["--plan", planPath, "--suite", "browser", "--shard", "1"]),
      ).toBe(
        "tests/e2e/greenhouse-fixture.e2e.ts tests/logic/greenhouse-filler.test.ts",
      );
      expect(
        runShard([
          "--plan",
          planPath,
          "--suite",
          "browser",
          "--shard",
          "1",
          "--runner",
          "bun",
        ]),
      ).toBe("tests/logic/greenhouse-filler.test.ts");
      expect(
        runShard([
          "--plan",
          planPath,
          "--suite",
          "browser",
          "--shard",
          "1",
          "--runner",
          "playwright",
        ]),
      ).toBe("tests/e2e/greenhouse-fixture.e2e.ts");
      // An empty suite prints nothing, which the workflow turns into a successful no-op.
      expect(
        runShard(["--plan", planPath, "--suite", "e2e", "--shard", "1"]),
      ).toBe("");
    } finally {
      rmSync(directory, { force: true, recursive: true });
    }
  });
});

describe("the real repository layout", () => {
  test("splits UI specs from the specs that need the pinned browser", () => {
    const reachesOfRepo = buildReach();
    const suiteFiles = reachesOfRepo.map((reach) => reach.file);

    expect(suiteFiles).toContain("tests/e2e/onboarding-settings.e2e.ts");
    expect(suiteFiles).toContain("tests/e2e/review-board.e2e.ts");
    expect(suiteFiles).toContain("tests/e2e/greenhouse-fixture.e2e.ts");
    expect(suiteFiles).toContain("tests/logic/browser-camoufox.test.ts");
    expect(suiteFiles).toContain("tests/logic/greenhouse-filler.test.ts");

    const browser = reachesOfRepo
      .filter((reach) => reach.browser)
      .map((reach) => reach.file);

    const ui = reachesOfRepo
      .filter((reach) => !reach.browser)
      .map((reach) => reach.file);

    expect(browser).toContain("tests/e2e/greenhouse-fixture.e2e.ts");
    expect(browser).toContain("tests/logic/greenhouse-filler.test.ts");
    // The ATS family suites share the guard through `portal-family-suite.ts`, one import away.
    expect(browser).toContain("tests/logic/zoho-recruit-fixture.test.ts");
    expect(browser).toContain("tests/logic/paylocity-fixture.test.ts");
    // Importing the browser driver is not the same as launching it; that test runs in the gate.
    expect(browser).not.toContain("tests/logic/browser-driver.test.ts");
    expect(ui).toContain("tests/e2e/m1-review-approve.e2e.ts");
    expect(ui).toContain("tests/e2e/onboarding-real-engine.e2e.ts");
    expect(ui).toContain("tests/e2e/onboarding-settings.e2e.ts");
    expect(ui).toContain("tests/e2e/review-board.e2e.ts");
    expect(ui).toContain("tests/e2e/mail-setup.e2e.ts");

    // The rule, not a snapshot: every Playwright spec lands in exactly one bucket, the UI bucket holds only specs,
    // and importing the browser driver is not the same as launching it.
    const specs = [
      ...new Glob("tests/e2e/**/*.e2e.ts").scanSync({ cwd: process.cwd() }),
    ].toSorted((left, right) => left.localeCompare(right));

    const classified = [
      ...ui,
      ...browser.filter((file) => file.endsWith(".e2e.ts")),
    ].toSorted((left, right) => left.localeCompare(right));

    expect(classified).toStrictEqual(specs);
    expect(new Set(classified).size).toBe(specs.length);
    expect(ui.every((file) => file.endsWith(".e2e.ts"))).toBe(true);
    expect(browser.every((file) => !ui.includes(file))).toBe(true);
  });

  test("a full run selects every Playwright spec exactly once", () => {
    const specs = [
      ...new Glob("tests/e2e/**/*.e2e.ts").scanSync({ cwd: process.cwd() }),
    ].toSorted((left, right) => left.localeCompare(right));

    const full = computePlan({
      changed: [],
      isMain: true,
      known: buildCoverage(),
      reaches: buildReach(),
    });

    const selected = [
      ...full.suites.e2e.selected,
      ...full.suites.browser.selected,
    ]
      .filter((file) => file.endsWith(".e2e.ts"))
      .toSorted((left, right) => left.localeCompare(right));

    const sharded = [...full.suites.e2e.shards, ...full.suites.browser.shards]
      .flatMap((shard) => shard.files)
      .filter((file) => file.endsWith(".e2e.ts"))
      .toSorted((left, right) => left.localeCompare(right));

    expect(selected).toStrictEqual(specs);
    expect(sharded).toStrictEqual(specs);
    expect(new Set(sharded).size).toBe(specs.length);
  });

  test("a web change selects every UI spec, not only the ones a snapshot named", () => {
    const uiSpecs = buildReach()
      .filter((reach) => reach.runner === "playwright" && !reach.browser)
      .map((reach) => reach.file)
      .toSorted((left, right) => left.localeCompare(right));

    const result = computePlan({
      changed: ["web/src/routes/review.tsx"],
      isMain: false,
      known: buildCoverage(),
      reaches: buildReach(),
    });

    expect(uiSpecs).toContain("tests/e2e/review-board.e2e.ts");
    expect(result.suites.e2e.selected).toStrictEqual(uiSpecs);
  });

  test("resolves workspace imports so a browser spec reaches the real driver", () => {
    const greenhouse = buildReach().find(
      (reach) => reach.file === "tests/e2e/greenhouse-fixture.e2e.ts",
    );

    expect(greenhouse?.modules).toContain("engine/src/browser/index.ts");
    expect(greenhouse?.modules).toContain(
      "engine/src/ats/greenhouse/adapter.ts",
    );
    expect(greenhouse?.modules).toContain("shared/src/facts.ts");
    expect(greenhouse?.modules).toContain(
      "tests/logic/greenhouse-fixture-server.ts",
    );
  });

  test("keeps shared contracts out of every partial run", () => {
    const result = plan(["shared/src/index.ts"], {
      known: [],
      reaches: buildReach(),
    });

    expect(result.full).toBe(true);
  });
});
