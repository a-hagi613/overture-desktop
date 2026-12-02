import { describe, expect, test } from "bun:test";

import {
  coversHead,
  decideSweeps,
  parseRuns,
  serverChanged,
} from "./main-sweeper.ts";
import type { RunSummary } from "./main-sweeper.ts";

/**
 * The main sweeper exists because a bot auto-merge lands on `main` without firing the `push` workflows. These tests
 * pin the decision: dispatch only what has no run for this HEAD, dispatch the deploy only when `server/**` moved, and
 * never dispatch twice for the same commit.
 */

const head = "a".repeat(40);
const older = "b".repeat(40);

function run(headSha: string, status = "completed"): RunSummary {
  return {
    conclusion: "success",
    createdAt: "2026-12-02T06:00:00Z",
    headSha,
    status,
  };
}

function decide(input: {
  required?: { workflow: string; runs: RunSummary[] }[];
  server?: { changed: boolean; runs: RunSummary[] };
}) {
  return decideSweeps({
    headSha: head,
    required: input.required ?? [
      { runs: [], workflow: "ci.yml" },
      { runs: [], workflow: "codeql.yml" },
    ],
    server: input.server ?? { changed: false, runs: [] },
  });
}

describe("coversHead", () => {
  test("counts a queued run, so the sweeper never dispatches the same HEAD twice", () => {
    expect(coversHead([run(head, "queued")], head)).toBe(true);
    expect(coversHead([run(head, "in_progress")], head)).toBe(true);
    expect(coversHead([run(head)], head)).toBe(true);
  });

  test("does not count a run for another commit", () => {
    expect(coversHead([run(older)], head)).toBe(false);
    expect(coversHead([], head)).toBe(false);
  });
});

describe("serverChanged", () => {
  test("detects the server workspace and the deploy workflow", () => {
    expect(serverChanged(["server/src/index.ts"])).toBe(true);
    expect(serverChanged(["web/src/app.tsx", "server/wrangler.jsonc"])).toBe(
      true,
    );
    expect(serverChanged([".github/workflows/server-deploy.yml"])).toBe(true);
  });

  test("ignores unrelated changes", () => {
    expect(serverChanged(["web/src/app.tsx", "engine/src/index.ts"])).toBe(
      false,
    );
    expect(serverChanged(["docs/SPEC.md"])).toBe(false);
    expect(serverChanged([])).toBe(false);
  });
});

describe("decideSweeps", () => {
  test("dispatches ci and codeql when main has no run for its HEAD", () => {
    expect(decide({})).toStrictEqual([
      {
        reason: `no ci.yml run exists for main at ${head}`,
        workflow: "ci.yml",
      },
      {
        reason: `no codeql.yml run exists for main at ${head}`,
        workflow: "codeql.yml",
      },
    ]);
  });

  test("dispatches only the missing workflow", () => {
    const decisions = decide({
      required: [
        { runs: [run(head)], workflow: "ci.yml" },
        { runs: [], workflow: "codeql.yml" },
      ],
    });

    expect(decisions.map((decision) => decision.workflow)).toStrictEqual([
      "codeql.yml",
    ]);
  });

  test("never dispatches the deploy when server code did not change", () => {
    expect(decide({ server: { changed: false, runs: [] } })).toHaveLength(2);
  });

  test("dispatches the deploy after a server change with no run for HEAD", () => {
    const decisions = decide({
      required: [
        { runs: [run(head)], workflow: "ci.yml" },
        { runs: [run(head)], workflow: "codeql.yml" },
      ],
      server: { changed: true, runs: [] },
    });

    expect(decisions.map((decision) => decision.workflow)).toStrictEqual([
      "server-deploy.yml",
    ]);
    expect(decisions[0]?.reason).toContain("server/** changed");
  });

  test("does not re-dispatch the deploy when a run for HEAD already exists", () => {
    const decisions = decide({
      server: { changed: true, runs: [run(head, "queued")] },
    });

    expect(decisions.map((decision) => decision.workflow)).toStrictEqual([
      "ci.yml",
      "codeql.yml",
    ]);
  });

  test("is empty when every run exists", () => {
    const decisions = decide({
      required: [
        { runs: [run(head)], workflow: "ci.yml" },
        { runs: [run(head)], workflow: "codeql.yml" },
      ],
      server: { changed: true, runs: [run(head)] },
    });

    expect(decisions).toStrictEqual([]);
  });
});

describe("parseRuns", () => {
  test("trims the API response and tolerates missing fields", () => {
    expect(
      parseRuns(
        JSON.stringify({
          workflow_runs: [
            {
              conclusion: null,
              created_at: "2026-12-02T06:00:00Z",
              head_sha: head,
              status: "queued",
            },
            {},
          ],
        }),
      ),
    ).toStrictEqual([
      {
        conclusion: null,
        createdAt: "2026-12-02T06:00:00Z",
        headSha: head,
        status: "queued",
      },
      { conclusion: null, createdAt: "", headSha: "", status: "" },
    ]);
  });

  test("accepts an empty body", () => {
    expect(parseRuns("{}")).toStrictEqual([]);
  });
});
