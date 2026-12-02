import { describe, expect, test } from "bun:test";

import { bunTestCommand, fixtureLanes, splitUnitTests } from "./test-unit.ts";

/**
 * The local unit check must mirror CI: one `bun test` process for the fast suite, and one process per Camoufox
 * fixture file, because several browser suites in one process close each other's browsers. These tests pin the
 * split so a file can never be dropped or run twice.
 */

const files = [
  "tests/logic/engine-state.test.ts",
  "tests/logic/zoho-recruit-fixture.test.ts",
  "tests/e2e/server.test.ts",
  "tests/logic/applicantpro-fixture.test.ts",
  "tests/logic/review-keys.test.ts",
];

const browserFiles = [
  "tests/logic/zoho-recruit-fixture.test.ts",
  "tests/e2e/greenhouse-fixture.e2e.ts",
  "tests/logic/applicantpro-fixture.test.ts",
];

describe("splitUnitTests", () => {
  test("runs the fast suite in one process and every browser fixture in its own", () => {
    const plan = splitUnitTests(files, browserFiles);

    expect(plan.inProcess).toStrictEqual([
      "tests/e2e/server.test.ts",
      "tests/logic/engine-state.test.ts",
      "tests/logic/review-keys.test.ts",
    ]);
    expect(plan.perFile).toStrictEqual([
      "tests/logic/applicantpro-fixture.test.ts",
      "tests/logic/zoho-recruit-fixture.test.ts",
    ]);
  });

  test("covers every discovered file exactly once and never invents one", () => {
    const plan = splitUnitTests(files, browserFiles);
    const placed = [...plan.inProcess, ...plan.perFile];

    expect(placed.toSorted()).toStrictEqual(files.toSorted());
    expect(new Set(placed).size).toBe(files.length);
  });

  test("keeps a browser file that the run did not discover out of the plan", () => {
    const plan = splitUnitTests(
      ["tests/logic/engine-state.test.ts"],
      browserFiles,
    );

    expect(plan.perFile).toStrictEqual([]);
    expect(plan.inProcess).toStrictEqual(["tests/logic/engine-state.test.ts"]);
  });

  test("deduplicates repeated paths and sorts both lists", () => {
    const plan = splitUnitTests(
      [
        "tests/logic/zoho-recruit-fixture.test.ts",
        "tests/logic/a.test.ts",
        "tests/logic/a.test.ts",
      ],
      ["tests/logic/zoho-recruit-fixture.test.ts"],
    );

    expect(plan.inProcess).toStrictEqual(["tests/logic/a.test.ts"]);
    expect(plan.perFile).toStrictEqual([
      "tests/logic/zoho-recruit-fixture.test.ts",
    ]);
  });
});

test("adds xvfb-run only when there is no display and it is installed", () => {
  const bun = process.execPath;

  expect(
    bunTestCommand(["a.test.ts"], { display: ":0", xvfb: true }),
  ).toStrictEqual([bun, "test", "a.test.ts"]);
  expect(
    bunTestCommand(["a.test.ts"], { display: undefined, xvfb: false }),
  ).toStrictEqual([bun, "test", "a.test.ts"]);
  expect(
    bunTestCommand(["a.test.ts"], { display: undefined, xvfb: true }),
  ).toStrictEqual(["xvfb-run", "-a", bun, "test", "a.test.ts"]);
});

describe("fixtureLanes", () => {
  const laneFiles = [
    "a.test.ts",
    "b.test.ts",
    "c.test.ts",
    "d.test.ts",
    "e.test.ts",
  ];

  test("puts every file in exactly one lane and keeps the lanes balanced", () => {
    const lanes = fixtureLanes(laneFiles, 2);
    const placed = lanes.flat();

    expect(placed.toSorted()).toStrictEqual(laneFiles.toSorted());
    expect(new Set(placed).size).toBe(laneFiles.length);
    expect(lanes.map((lane) => lane.length)).toStrictEqual([3, 2]);
  });

  test("is stable and never uses more lanes than files", () => {
    expect(fixtureLanes(laneFiles, 3)).toStrictEqual(
      fixtureLanes(laneFiles, 3),
    );
    expect(fixtureLanes(["a.test.ts"], 3)).toStrictEqual([["a.test.ts"]]);
    expect(fixtureLanes([], 3)).toStrictEqual([]);
  });
});
