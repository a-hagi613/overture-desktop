/**
 * The hygiene guards ported from Overture `0f52307d`: workflow configuration, the design scale and the
 * built-bundle copy walk. Each guard is tested on a passing input and on the failure it exists to catch, so a
 * guard that quietly stops matching fails here before it lets a bad workflow, an off-scale token or a canvas
 * annotation through.
 */

import { describe, expect, test } from "bun:test";

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import {
  findBunVersionDrift,
  findMainCancellationProblems,
  findPlaywrightBrowserProblems,
  findScheduledSpendProblems,
  keepsRunningMainRun,
  readBunVersions,
  readCancelInProgress,
  SPEND_ALLOWLIST,
  workflowJobs,
} from "../../scripts/workflow-config-guard.ts";
import {
  findOffScaleDesignToken,
  findRawSizeDeclarations,
} from "../../scripts/design-scale-guard.ts";
import {
  findBundleAnnotationProblems,
  findCanvasAnnotations,
} from "../../scripts/check-copy-dist.ts";

const root = join(import.meta.dir, "..", "..");
const workflowDirectory = join(root, ".github", "workflows");

interface WorkflowFile {
  readonly path: string;
  readonly source: string;
}

function repositoryWorkflows(): WorkflowFile[] {
  return readdirSync(workflowDirectory)
    .filter((file) => file.endsWith(".yml") || file.endsWith(".yaml"))
    .toSorted()
    .map((file) => ({
      path: file,
      source: readFileSync(join(workflowDirectory, file), "utf8"),
    }));
}

function pinnedBunVersion(): string {
  const source = readFileSync(join(root, "package.json"), "utf8");

  return (
    /"bun":\s*"(?<version>[^"]+)"/u.exec(source)?.groups?.["version"] ?? ""
  );
}

function workflowSources() {
  return repositoryWorkflows().map((workflow) => ({
    path: workflow.path,
    versions: readBunVersions(workflow.source),
  }));
}

function envLine(name: string): string {
  return `          ${name}: \${{ secrets.${name} }}`;
}

function scheduledWorkflow(envLines: readonly string[]): string {
  return [
    "name: Example",
    "",
    "on:",
    "  schedule:",
    '    - cron: "0 6 * * *"',
    "  workflow_dispatch:",
    "",
    "jobs:",
    "  spend:",
    "    runs-on: ubuntu-latest",
    "    steps:",
    "      - name: Run",
    "        env:",
    ...envLines,
    "        run: bun run scripts/example.ts",
  ].join("\n");
}

describe("workflow-config-guard: Bun versions", () => {
  test("a workflow pinned to the package.json Bun version passes", () => {
    expect(
      findBunVersionDrift({
        pinned: "1.4.5",
        workflows: [{ path: "ci.yml", versions: ["1.4.5"] }],
      }),
    ).toStrictEqual([]);
  });

  test("a workflow on latest is reported", () => {
    const problems = findBunVersionDrift({
      pinned: "1.4.5",
      workflows: [{ path: "release.yml", versions: ["latest"] }],
    });

    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("release.yml");
    expect(problems[0]).toContain("latest");
    expect(problems[0]).toContain("1.4.5");
  });

  test("one unpinned step among several pinned ones is reported", () => {
    expect(
      findBunVersionDrift({
        pinned: "1.4.5",
        workflows: [{ path: "ci.yml", versions: ["1.4.5", "latest"] }],
      }),
    ).toHaveLength(1);
  });

  test("a workflow that does not install Bun is ignored", () => {
    expect(
      findBunVersionDrift({
        pinned: "1.4.5",
        workflows: [{ path: "codeql.yml", versions: [] }],
      }),
    ).toStrictEqual([]);
  });

  test("readBunVersions reads every setup-bun pin in a workflow", () => {
    const source = [
      "      - uses: oven-sh/setup-bun@0123456",
      "        with:",
      "          bun-version: 1.4.5",
      "      - uses: oven-sh/setup-bun@0123456",
      "        with:",
      '          bun-version: "latest"',
    ].join("\n");

    expect(readBunVersions(source)).toStrictEqual(["1.4.5", "latest"]);
  });

  test("every shipped workflow pins the Bun version package.json requires", () => {
    const pinned = pinnedBunVersion();

    expect(pinned).not.toBe("");

    expect(
      findBunVersionDrift({ pinned, workflows: workflowSources() }),
    ).toStrictEqual([]);
  });
});

describe("workflow-config-guard: dangerous triggers", () => {
  test("no automatic workflow passes a secret that spends real money", () => {
    expect(
      findScheduledSpendProblems({
        workflows: repositoryWorkflows(),
        allow: SPEND_ALLOWLIST,
      }),
    ).toStrictEqual([]);
  });

  test("a scheduled workflow that passes a spend key is reported", () => {
    const problems = findScheduledSpendProblems({
      workflows: [
        {
          path: "nightly.yml",
          source: scheduledWorkflow([envLine("BROWSER_USE_API_KEY")]),
        },
      ],
    });

    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(".github/workflows/nightly.yml");
    expect(problems[0]).toContain("schedule");
    expect(problems[0]).toContain("BROWSER_USE_API_KEY");
    expect(problems[0]).toContain("allow-list");
  });

  test("a workflow that spends on every push is reported, not only a cron one", () => {
    const problems = findScheduledSpendProblems({
      workflows: [
        {
          path: "ci-spend.yml",
          source: [
            "name: CI spend",
            "",
            "on:",
            "  pull_request:",
            "",
            "jobs:",
            "  gate:",
            "    runs-on: ubuntu-latest",
            "    steps:",
            "      - run: bun run scripts/spend.ts",
            "        env:",
            envLine("ANTHROPIC_API_KEY"),
          ].join("\n"),
        },
      ],
    });

    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("pull_request");
    expect(problems[0]).toContain("ANTHROPIC_API_KEY");
  });

  test("an inline or scalar on: trigger is read as automatic", () => {
    const inline = findScheduledSpendProblems({
      workflows: [
        {
          path: "inline.yml",
          source: [
            "on: [push, workflow_dispatch]",
            "jobs:",
            "  gate:",
            "    steps:",
            "      - env:",
            envLine("FREEHIRE_API_KEY"),
          ].join("\n"),
        },
      ],
    });

    expect(inline).toHaveLength(1);
    expect(inline[0]).toContain("push");

    const scalar = findScheduledSpendProblems({
      workflows: [
        {
          path: "scalar.yml",
          source: [
            "on: schedule",
            "jobs:",
            "  gate:",
            "    steps:",
            "      - env:",
            envLine("GEMINI_API_KEY"),
          ].join("\n"),
        },
      ],
    });

    expect(scalar).toHaveLength(1);
    expect(scalar[0]).toContain("schedule");
  });

  test("a workflow_dispatch-only tool may read a spend secret", () => {
    expect(
      findScheduledSpendProblems({
        workflows: [
          {
            path: "ops.yml",
            source: [
              "name: Ops",
              "",
              "on:",
              "  workflow_dispatch:",
              "",
              "jobs:",
              "  run:",
              "    runs-on: ubuntu-latest",
              "    steps:",
              "      - run: bun run scripts/live.ts",
              "        env:",
              envLine("FREEHIRE_API_KEY"),
            ].join("\n"),
          },
        ],
      }),
    ).toStrictEqual([]);
  });

  test("an allow-list entry permits exactly the secret it names", () => {
    const source = scheduledWorkflow([
      envLine("ANTHROPIC_API_KEY"),
      envLine("GEMINI_API_KEY"),
    ]);

    const problems = findScheduledSpendProblems({
      workflows: [{ path: "nightly.yml", source }],
      allow: [
        {
          workflow: "nightly.yml",
          secrets: ["ANTHROPIC_API_KEY"],
          reason: "the owner approved one nightly scoring pass",
        },
      ],
    });

    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("GEMINI_API_KEY");
  });

  test("an allow-list entry that outlived its secret is reported as stale", () => {
    const problems = findScheduledSpendProblems({
      workflows: [{ path: "nightly.yml", source: scheduledWorkflow([]) }],
      allow: [
        {
          workflow: "nightly.yml",
          secrets: ["BROWSER_USE_API_KEY"],
          reason: "the workflow used to fill forms nightly",
        },
      ],
    });

    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("stale");
    expect(problems[0]).toContain("BROWSER_USE_API_KEY");
  });

  test("an allow-list entry for a workflow that no longer exists is reported", () => {
    const problems = findScheduledSpendProblems({
      workflows: [{ path: "nightly.yml", source: scheduledWorkflow([]) }],
      allow: [
        {
          workflow: "deleted.yml",
          secrets: ["ANTHROPIC_API_KEY"],
          reason: "the workflow was removed",
        },
      ],
    });

    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("deleted.yml");
  });
});

describe("workflow-config-guard: main runs are never cancelled", () => {
  // Built from a variable so the literal GitHub expression is not mistaken for a template placeholder.
  const dollar = "$";
  const singleQuoted = `${dollar}{{ github.ref != 'refs/heads/main' }}`;
  const doubleQuoted = `${dollar}{{ github.ref != "refs/heads/main" }}`;

  test("ci.yml leaves the running push run on main alone", () => {
    const source = readFileSync(join(workflowDirectory, "ci.yml"), "utf8");

    expect(readCancelInProgress(source)).toBe(singleQuoted);
    expect(keepsRunningMainRun(readCancelInProgress(source))).toBe(true);
    expect(
      findMainCancellationProblems([{ path: "ci.yml", source }]),
    ).toStrictEqual([]);
  });

  test("keeps cancel-in-progress for pull requests", () => {
    const source = [
      "concurrency:",
      `  group: ci-${dollar}{{ github.ref }}`,
      `  cancel-in-progress: ${dollar}{{ github.event_name == 'pull_request' }}`,
    ].join("\n");

    expect(keepsRunningMainRun(readCancelInProgress(source))).toBe(false);
  });

  test("rejects a literal or missing value, which cancels main", () => {
    for (const value of [
      "true",
      "false",
      `${dollar}{{ github.ref != 'refs/heads/pr' }}`,
    ]) {
      expect(keepsRunningMainRun(value)).toBe(false);
    }

    expect(keepsRunningMainRun(null)).toBe(false);
    expect(readCancelInProgress("name: CI\non: push\n")).toBeNull();
  });

  test("accepts either quote style and ignores a comment after the value", () => {
    for (const expression of [singleQuoted, doubleQuoted]) {
      expect(
        readCancelInProgress(
          `concurrency:\n  cancel-in-progress: ${expression} # keep main\n`,
        ),
      ).toBe(expression);
      expect(keepsRunningMainRun(expression)).toBe(true);
    }
  });

  test("flags a ci.yml whose cancel-in-progress is true", () => {
    const source = "concurrency:\n  group: ci\n  cancel-in-progress: true\n";
    const problems = findMainCancellationProblems([{ path: "ci.yml", source }]);

    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("cancels the running push run on main");
    expect(findMainCancellationProblems([])).toStrictEqual([]);
  });
});

describe("workflow-config-guard: Playwright jobs install their browser", () => {
  test("ci.yml installs Chromium in every job that runs the Playwright runner", () => {
    const source = readFileSync(join(workflowDirectory, "ci.yml"), "utf8");

    expect(
      findPlaywrightBrowserProblems([{ path: "ci.yml", source }]),
    ).toStrictEqual([]);
  });

  test("flags a job that runs playwright test without installing Chromium", () => {
    const source = [
      "jobs:",
      "  browser:",
      "    steps:",
      "      - name: Fixture E2E",
      "        run: bunx playwright test --config tests/e2e/playwright.config.ts",
      "",
      "  e2e:",
      "    steps:",
      "      - run: bunx playwright install --with-deps chromium",
      "      - run: bunx playwright test --workers=1",
    ].join("\n");

    const problems = findPlaywrightBrowserProblems([
      { path: "ci.yml", source },
    ]);

    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("job browser");
    expect(problems[0]).toContain("browserType.launch");
  });

  test("a job that installs Chromium elsewhere still fails the check", () => {
    const source = [
      "jobs:",
      "  e2e:",
      "    steps:",
      "      - run: bunx playwright test --workers=1",
      "  other:",
      "    steps:",
      "      - run: bunx playwright install --with-deps chromium",
    ].join("\n");

    expect(
      findPlaywrightBrowserProblems([{ path: "ci.yml", source }]),
    ).toHaveLength(1);
  });

  test("does not flag a job that never runs Playwright", () => {
    const source = [
      "jobs:",
      "  gate:",
      "    steps:",
      "      - run: bun test",
    ].join("\n");

    expect(
      findPlaywrightBrowserProblems([{ path: "ci.yml", source }]),
    ).toStrictEqual([]);
    expect(workflowJobs("name: CI\n")).toStrictEqual([]);
  });
});

describe("design-scale-guard", () => {
  test("every arbitrary font-size utility is off the nine typography tokens", () => {
    for (const token of [
      "text-[13px]",
      "text-[12.5px]",
      "text-[10.5px]",
      "text-[1rem]",
      "text-[0.875rem]",
      "text-lg",
      "text-xl",
      "text-2xl",
      "text-9xl",
    ]) {
      expect(findOffScaleDesignToken(`flex ${token} font-serif`)).toBe(token);
    }
  });

  test("arbitrary spacing utilities are off the 4px scale", () => {
    for (const token of [
      "p-[13px]",
      "gap-[7px]",
      "mt-[2rem]",
      "px-[26px]",
      "p-[22px_24px_18px]",
      "px-[22px_24px]",
    ]) {
      expect(findOffScaleDesignToken(`flex ${token}`)).toBe(token);
    }
  });

  test("the tokens, the scale and layout widths are allowed", () => {
    for (const className of [
      "text-hero",
      "text-section",
      "text-page-title",
      "text-workspace-title",
      "text-card-title",
      "text-panel-title",
      "text-metric",
      "text-kpi",
      "text-eyebrow",
      "text-base",
      "text-sm",
      "text-xs",
      "p-4",
      "gap-3",
      "mt-0.5",
      "rounded-[16px]",
      "max-w-[1200px]",
    ]) {
      expect(findOffScaleDesignToken(className)).toBeNull();
    }
  });

  test("bun run verify runs the design-scale guard, so off-scale type cannot land", () => {
    const verify = readFileSync(join(root, "scripts", "verify.ts"), "utf8");

    expect(verify).toContain('"scripts/design-scale-guard.ts"');
  });
});

describe("design-scale-guard on the server-rendered pages", () => {
  test("raw CSS type and spacing declarations are findings, with their line", () => {
    const findings = findRawSizeDeclarations(
      "server/example.css",
      `h1 { font-size: 1.15rem; }
.card { padding: 1.25rem 1.5rem; }
p { line-height: 1.6; }
.actions { gap: 0.75rem; }
body { font: 16px/1.6 system-ui; }
.note { margin: 0 0 2rem; }`,
    );

    expect(findings).toEqual([
      "server/example.css:1: font-size: 1.15rem",
      "server/example.css:2: padding: 1.25rem 1.5rem",
      "server/example.css:3: line-height: 1.6",
      "server/example.css:4: gap: 0.75rem",
      "server/example.css:5: font: 16px/1.6 system-ui",
      "server/example.css:6: margin: 0 0 2rem",
    ]);
  });

  test("token custom properties, var() references and non-scale properties are allowed", () => {
    for (const css of [
      "--text-page-title: clamp(32px, 3vw, 42px);",
      "--text-page-title--line-height: 1.08;",
      "--space-16: 16px;",
      ".a { font-size: var(--text-sm); }",
      ".a { padding: var(--space-4) var(--space-6); }",
      ".a { margin: 0 auto; }",
      ".a { border-radius: 12px; border-left: 3px solid; }",
      ".a { max-width: 36rem; }",
      ".a { min-height: 44px; }",
    ]) {
      expect(findRawSizeDeclarations("server/example.css", css)).toEqual([]);
    }
  });

  test("every server source file is free of raw type and spacing sizes", () => {
    const source = join(root, "server", "src");

    const findings = readdirSync(source, { encoding: "utf8", recursive: true })
      .filter((entry) => entry.endsWith(".ts"))
      .toSorted()
      .flatMap((entry) =>
        findRawSizeDeclarations(
          join("server", "src", entry),
          readFileSync(join(source, entry), "utf8"),
        ),
      );

    expect(findings).toEqual([]);
  });
});

describe("check-copy-dist", () => {
  test("finds a canvas annotation in a built bundle", () => {
    for (const annotation of [
      "figure 3",
      "Figure 4",
      "fig. 2",
      "artboard 7",
      "board note: swap the hero",
      "see §2.1",
      "a folio marker",
    ]) {
      expect(
        findCanvasAnnotations("app.abcdef.js", `copy … ${annotation} … copy`),
      ).toHaveLength(1);
    }
  });

  test("leaves ordinary copy alone", () => {
    for (const copy of [
      "Figure out what fits.",
      "A portfolio of work.",
      "Ready to send.",
      "Needs you: answer one question.",
    ]) {
      expect(findCanvasAnnotations("app.abcdef.js", copy)).toStrictEqual([]);
    }
  });

  test("reports the file and the surrounding copy for each annotation", () => {
    const findings = findBundleAnnotationProblems([
      { path: "web/dist/assets/app.js", text: "…Figure 9…" },
      { path: "web/dist/index.html", text: "Ready to send." },
    ]);

    expect(findings).toHaveLength(1);
    expect(findings[0]?.path).toBe("web/dist/assets/app.js");
    expect(findings[0]?.match).toBe("Figure 9");
  });
});
