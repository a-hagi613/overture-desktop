/**
 * The workflow-configuration guard: every GitHub workflow stays on the pinned Bun version, and no workflow that
 * fires without a person asking may pass a secret that spends real money at a third party.
 *
 * Ported from Overture `0f52307d:scripts/workflow-config-guard.ts`, trimmed to the checks `overture-desktop` can
 * enforce today: Bun pin drift and automatic spend secrets. The Overture Cloudflare-deploy and auto-merge rules
 * describe that repository's deploy path, not this one.
 *
 * Run with `bun run scripts/workflow-config-guard.ts`; `tests/logic/hygiene-guards.test.ts` covers both outcomes.
 */

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

export interface WorkflowPins {
  readonly path: string;
  readonly versions: readonly string[];
}

export interface BunVersionDriftInput {
  readonly pinned: string;
  readonly workflows: readonly WorkflowPins[];
}

/**
 * Every `bun-version:` a workflow sets.
 * @param source The workflow source.
 * @returns The versions in declaration order.
 */
export function readBunVersions(source: string): string[] {
  return [...source.matchAll(/bun-version:\s*["']?(?<version>[^\s"']+)/gu)].map(
    (match) => match.groups?.["version"] ?? "",
  );
}

/**
 * Finds a workflow that installs a different Bun version than `package.json` pins.
 * @param input The pinned version and every workflow's pins.
 * @returns One problem per drifted pin.
 */
export function findBunVersionDrift(input: BunVersionDriftInput): string[] {
  const problems: string[] = [];

  for (const workflow of input.workflows) {
    for (const version of workflow.versions) {
      if (version !== input.pinned) {
        problems.push(
          `.github/workflows/${workflow.path} sets bun-version: ${version}, but package.json pins ${input.pinned}; pin the same version so a runner release cannot break the job`,
        );
      }
    }
  }

  return problems;
}

/**
 * Every repository secret that spends real money at a third party. Anthropic bills per token and FreeHire bills per
 * call; Browser Use and Gemini are retired but stay listed so a reintroduced key cannot slip in silently.
 */
export const SPEND_SECRET_NAMES = [
  "ANTHROPIC_API_KEY",
  "BROWSER_USE_API_KEY",
  "FREEHIRE_API_KEY",
  "GEMINI_API_KEY",
] as const;

const AUTOMATIC_TRIGGERS = [
  "pull_request",
  "pull_request_target",
  "push",
  "release",
  "schedule",
  "workflow_run",
] as const;

export interface WorkflowSource {
  readonly path: string;
  readonly source: string;
}

export interface SpendAllowlistEntry {
  readonly workflow: string;
  readonly secrets: readonly string[];
  readonly reason: string;
}

export interface ScheduledSpendInput {
  readonly workflows: readonly WorkflowSource[];
  readonly allow?: readonly SpendAllowlistEntry[];
}

/**
 * The allow-list the owner has approved. `server-deploy.yml` publishes the Worker's secrets to Cloudflare on a
 * push; it makes no Anthropic call, so it may name the key it installs.
 */
export const SPEND_ALLOWLIST: readonly SpendAllowlistEntry[] = [
  {
    workflow: "server-deploy.yml",
    secrets: ["ANTHROPIC_API_KEY"],
    reason:
      "the deploy publishes the Worker's secret to Cloudflare and makes no Anthropic call",
  },
];

function triggerBlock(source: string) {
  const lines = source.split("\n");
  const start = lines.findIndex((line) => /^on:\s*$/u.test(line));

  if (start === -1) {
    return lines.filter((line) => /^on:\s*\S+/u.test(line));
  }

  const block: string[] = [];

  for (const line of lines.slice(start + 1)) {
    const trimmed = line.trim();

    if (trimmed === "" || trimmed.startsWith("#")) {
      block.push(line);
      continue;
    }

    if (!/^\s/u.test(line)) {
      break;
    }

    block.push(line);
  }

  return block;
}

/**
 * The `cancel-in-progress` value a workflow sets in its top-level `concurrency:` block.
 * @param source The workflow source.
 * @returns The trimmed expression or boolean literal, or null when there is none.
 */
export function readCancelInProgress(source: string): string | null {
  const lines = source.split("\n");
  const start = lines.findIndex((line) => /^concurrency:\s*$/u.test(line));

  if (start === -1) {
    return null;
  }

  for (const line of lines.slice(start + 1)) {
    if (/^\S/u.test(line)) {
      break;
    }

    const value = /^\s+cancel-in-progress:\s*(?<value>[^#]+)/u.exec(line)
      ?.groups?.["value"];

    if (value !== undefined) {
      return value.trim();
    }
  }

  return null;
}

/**
 * Whether a `cancel-in-progress` expression leaves the running `main` push run alone. A literal `true` (or any
 * expression that does not single out `refs/heads/main`) cancels it, so a burst of merges can keep `main` from ever
 * finishing a run.
 * @param expression The workflow's `cancel-in-progress` value, or null when it has none.
 * @returns True when the expression is false for `refs/heads/main`.
 */
export function keepsRunningMainRun(expression: string | null): boolean {
  if (expression === null) {
    return false;
  }

  return /github\.ref\s*!=\s*['"]refs\/heads\/main['"]/u.test(expression);
}

/**
 * Flags a `ci.yml` that cancels its running push run on `main`.
 * @param workflows Every workflow source.
 * @returns One problem per offending `ci.yml`.
 */
export function findMainCancellationProblems(
  workflows: readonly WorkflowSource[],
): string[] {
  const ci = workflows.find((workflow) => workflow.path === "ci.yml");

  if (ci === undefined) {
    return [];
  }

  if (keepsRunningMainRun(readCancelInProgress(ci.source))) {
    return [];
  }

  return [
    "ci.yml cancels the running push run on main, so a burst of merges can keep main from finishing a run; set cancel-in-progress to an expression that is false for refs/heads/main",
  ];
}

/**
 * The triggers that fire this workflow without a person choosing it, in declaration order.
 * @param source The workflow source.
 * @returns The automatic triggers found in the workflow's `on:` block.
 */
export function automaticTriggers(source: string): string[] {
  const found = new Set<string>();

  for (const line of triggerBlock(source)) {
    const keyed = /^\s*(?<trigger>[a-z_]+)\s*:/u.exec(line)?.groups?.[
      "trigger"
    ];

    const inline = /^on:\s*\[(?<list>[^\]]*)\]/u.exec(line)?.groups?.["list"];

    const scalar = /^on:\s*(?<trigger>[a-z_]+)\s*$/u.exec(line)?.groups?.[
      "trigger"
    ];

    if (keyed !== undefined) {
      found.add(keyed);
    }

    if (inline !== undefined) {
      for (const name of inline.split(",")) {
        found.add(name.trim());
      }
    }

    if (scalar !== undefined) {
      found.add(scalar);
    }
  }

  return AUTOMATIC_TRIGGERS.filter((trigger) => found.has(trigger));
}

interface SpendSecretUse {
  readonly secret: string;
  readonly line: number;
  readonly job: string | null;
}

function spendSecretUses(source: string): SpendSecretUse[] {
  const uses: SpendSecretUse[] = [];
  const seen = new Set<string>();
  let job: string | null = null;

  for (const [index, line] of source.split("\n").entries()) {
    const jobMatch = /^ {2}(?<job>[A-Za-z0-9_-]+):\s*$/u.exec(line);
    const matchedJob = jobMatch?.groups?.["job"];

    if (matchedJob !== undefined) {
      job = matchedJob;
    }

    for (const secret of SPEND_SECRET_NAMES) {
      const readsSecret = new RegExp(
        `secrets(?:\\.|\\[\\s*['"]?)${secret}\\b`,
        "u",
      ).test(line);

      const setsSecret = new RegExp(
        `^\\s*(?:-\\s*)?${secret}\\s*[:=]`,
        "u",
      ).test(line);

      if (!readsSecret && !setsSecret) {
        continue;
      }

      const key = `${secret}:${String(index)}`;

      if (!seen.has(key)) {
        seen.add(key);
        uses.push({ secret, line: index + 1, job });
      }
    }
  }

  return uses;
}

/**
 * Checks that no workflow which runs without a person asking can pass a secret that spends real money. A cron that
 * fills real forms, or a nightly catalog job that re-runs Haiku, spends without anyone doing anything; this guard
 * fails the build when an automatic workflow names a spend key and no allow-list entry says why.
 * @param input Every workflow source, plus the allow-list entries that were approved.
 * @returns Every workflow that could spend, and every stale allow-list entry; empty when there is nothing to spend.
 */
export function findScheduledSpendProblems(
  input: ScheduledSpendInput,
): string[] {
  const problems: string[] = [];
  const allow = input.allow ?? [];

  for (const workflow of input.workflows) {
    const triggers = automaticTriggers(workflow.source);

    if (triggers.length === 0) {
      continue;
    }

    const entry = allow.find(
      (candidate) => candidate.workflow === workflow.path,
    );

    for (const use of spendSecretUses(workflow.source)) {
      if (entry?.secrets.includes(use.secret) === true) {
        continue;
      }

      const where = use.job === null ? "" : `, job ${use.job}`;

      problems.push(
        `.github/workflows/${workflow.path} runs on ${triggers.join(", ")} and passes ${use.secret} (line ${String(use.line)}${where}); no automatic workflow may spend real money — remove the secret, make the job workflow_dispatch only, or add an allow-list entry with the reason`,
      );
    }
  }

  for (const entry of allow) {
    const workflow = input.workflows.find(
      (candidate) => candidate.path === entry.workflow,
    );

    if (workflow === undefined) {
      problems.push(
        `the spend allow-list names .github/workflows/${entry.workflow}, which does not exist; delete the stale entry`,
      );
      continue;
    }

    if (automaticTriggers(workflow.source).length === 0) {
      problems.push(
        `the spend allow-list names .github/workflows/${entry.workflow}, which no longer runs automatically; delete the stale entry`,
      );
      continue;
    }

    const uses = spendSecretUses(workflow.source);

    for (const secret of entry.secrets) {
      if (!uses.some((use) => use.secret === secret)) {
        problems.push(
          `the spend allow-list allows ${secret} in .github/workflows/${entry.workflow}, which no longer passes it; delete the stale entry`,
        );
      }
    }
  }

  return problems;
}

/**
 * The `ci.yml` jobs by their top-level key, with the body lines below each header.
 * @param source The workflow source.
 * @returns One entry per job, in declaration order; empty when the workflow declares no jobs.
 */
export function workflowJobs(source: string): { name: string; body: string }[] {
  const lines = source.split("\n");
  const start = lines.findIndex((line) => /^jobs:\s*$/u.test(line));

  if (start === -1) {
    return [];
  }

  const jobs: { name: string; body: string }[] = [];
  let current: { name: string; body: string[] } | null = null;

  for (const line of lines.slice(start + 1)) {
    const header = /^ {2}(?<name>[A-Za-z0-9_-]+):\s*$/u.exec(line);

    if (header !== null) {
      if (current !== null) {
        jobs.push({ body: current.body.join("\n"), name: current.name });
      }

      current = { body: [], name: header.groups?.["name"] ?? "" };
      continue;
    }

    // Any line at column zero closes the `jobs:` block.
    if (/^\S/u.test(line)) {
      break;
    }

    current?.body.push(line);
  }

  if (current !== null) {
    jobs.push({ body: current.body.join("\n"), name: current.name });
  }

  return jobs;
}

/**
 * Finds a job that runs the Playwright runner without installing the Chromium build that runner launches. The
 * Camoufox fixture suite also holds Playwright specs, and one of them drives the UI in Chromium while the engine
 * drives the pinned Camoufox page, so a job that skips the Playwright install fails inside `browserType.launch`
 * before the first assertion.
 * @param workflows Every workflow source.
 * @returns One problem per job that runs Playwright without its browser.
 */
export function findPlaywrightBrowserProblems(
  workflows: readonly WorkflowSource[],
): string[] {
  const problems: string[] = [];

  for (const workflow of workflows) {
    for (const job of workflowJobs(workflow.source)) {
      const runsPlaywright = /\bplaywright\s+test\b/u.test(job.body);

      const installsChromium =
        /\bplaywright\s+install\b[^\n]*\bchromium\b/u.test(job.body);

      if (runsPlaywright && !installsChromium) {
        problems.push(
          `.github/workflows/${workflow.path} job ${job.name} runs playwright test but never installs Chromium; add \`bunx playwright install --with-deps chromium\` so the spec does not fail inside browserType.launch`,
        );
      }
    }
  }

  return problems;
}

if (import.meta.main) {
  const pinned = /"bun":\s*"(?<version>[^"]+)"/u.exec(
    readFileSync(join(process.cwd(), "package.json"), "utf8"),
  )?.groups?.["version"];

  if (pinned === undefined) {
    throw new Error("workflow-config: package.json does not pin engines.bun");
  }

  const directory = join(process.cwd(), ".github", "workflows");

  const workflows = readdirSync(directory)
    .filter((file) => file.endsWith(".yml") || file.endsWith(".yaml"))
    .toSorted()
    .map((file) => ({
      path: file,
      source: readFileSync(join(directory, file), "utf8"),
    }));

  const problems = [
    ...findBunVersionDrift({
      pinned,
      workflows: workflows.map((workflow) => ({
        path: workflow.path,
        versions: readBunVersions(workflow.source),
      })),
    }),
    ...findScheduledSpendProblems({ workflows, allow: SPEND_ALLOWLIST }),
    ...findMainCancellationProblems(workflows),
    ...findPlaywrightBrowserProblems(workflows),
  ];

  for (const problem of problems) {
    process.stderr.write(`workflow-config: ${problem}\n`);
  }

  if (problems.length > 0) {
    process.exitCode = 1;
  } else {
    process.stdout.write(
      `workflow-config: ${String(workflows.length)} workflows on Bun ${pinned}, no automatic spend secrets\n`,
    );
  }
}
