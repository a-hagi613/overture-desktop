/**
 * Dispatches the `main` runs a bot merge skipped (`docs/SPEC.md` §20).
 *
 * Merges performed with the workflow `GITHUB_TOKEN` do not trigger `push` workflows, so a pull request that
 * auto-merges can land on `main` with no `CI`, no `CodeQL` and no `Server deploy` run. This sweeper looks at the
 * current `main` HEAD and dispatches only the workflows that have no run for it; the server deploy is dispatched only
 * when `server/**` changed after the last successful deploy. It runs from `.github/workflows/main-sweeper.yml` on a
 * short schedule and when the Auto-merge workflow finishes.
 *
 * Usage: `bun run scripts/main-sweeper.ts [--dry-run]`
 */

import { z } from "zod";

/** One workflow run, trimmed to what the decision needs. */
export interface RunSummary {
  headSha: string;
  status: string;
  conclusion: string | null;
  createdAt: string;
}

/** A workflow that must always have a run for `main` HEAD. */
export interface RequiredWorkflow {
  workflow: string;
  runs: readonly RunSummary[];
}

/** Everything the sweep decision depends on. */
export interface SweepInput {
  headSha: string;
  required: readonly RequiredWorkflow[];
  server: { changed: boolean; runs: readonly RunSummary[] };
}

/** One workflow to dispatch, with the reason it is missing. */
export interface SweepDecision {
  workflow: string;
  reason: string;
}

/** Workflows every `main` HEAD needs, in dispatch order. */
export const REQUIRED_WORKFLOWS = ["ci.yml", "codeql.yml"] as const;

/** The server deploy workflow and the paths that may trigger it. */
export const SERVER_DEPLOY_WORKFLOW = "server-deploy.yml";

const SERVER_PATHS = ["server/", ".github/workflows/server-deploy.yml"];

const runSchema = z.object({
  conclusion: z.string().nullish(),
  created_at: z.string().default(""),
  head_sha: z.string().default(""),
  status: z.string().default(""),
});

const runsSchema = z.object({
  workflow_runs: z.array(runSchema).default([]),
});

const compareSchema = z.object({
  files: z.array(z.object({ filename: z.string() })).default([]),
});

/**
 * Whether a workflow already has a run for this commit, whatever its state (queued runs count, so the sweeper never
 * dispatches the same HEAD twice).
 * @param runs The workflow's recent runs on `main`.
 * @param headSha The `main` HEAD commit.
 * @returns True when a run for that commit exists.
 */
export function coversHead(
  runs: readonly RunSummary[],
  headSha: string,
): boolean {
  return runs.some((run) => run.headSha === headSha);
}

/**
 * Whether a changed-file list touches the server deploy's paths.
 * @param files Repository-relative paths from the compare API.
 * @returns True when the deploy must run.
 */
export function serverChanged(files: readonly string[]): boolean {
  return files.some((file) =>
    SERVER_PATHS.some((prefix) => file.startsWith(prefix)),
  );
}

/**
 * Decides which workflows to dispatch for one `main` HEAD.
 * @param input The HEAD, each required workflow's runs, and the server deploy state.
 * @returns The workflows to dispatch, in a stable order; empty when every run exists.
 */
export function decideSweeps(input: SweepInput): SweepDecision[] {
  const decisions: SweepDecision[] = [];

  for (const workflow of input.required) {
    if (!coversHead(workflow.runs, input.headSha)) {
      decisions.push({
        workflow: workflow.workflow,
        reason: `no ${workflow.workflow} run exists for main at ${input.headSha}`,
      });
    }
  }

  if (input.server.changed && !coversHead(input.server.runs, input.headSha)) {
    decisions.push({
      workflow: SERVER_DEPLOY_WORKFLOW,
      reason: `server/** changed since the last successful deploy and main at ${input.headSha} has no deploy run`,
    });
  }

  return decisions;
}

/**
 * Parses the runs API JSON into the trimmed summaries.
 * @param json The response body.
 * @returns One summary per run, newest first as the API returns them.
 */
export function parseRuns(json: string): RunSummary[] {
  const raw: unknown = JSON.parse(json);

  return runsSchema.parse(raw).workflow_runs.map((run) => ({
    conclusion: run.conclusion ?? null,
    createdAt: run.created_at,
    headSha: run.head_sha,
    status: run.status,
  }));
}

function gh(args: readonly string[]) {
  const child = Bun.spawnSync({
    cmd: ["gh", ...args],
    stderr: "inherit",
    stdout: "pipe",
  });

  if (child.exitCode !== 0) {
    throw new Error(`gh ${args.join(" ")} failed`);
  }

  return child.stdout.toString().trim();
}

function ghJson(path: string): string {
  return gh(["api", path]);
}

function runsFor(repo: string, workflow: string, status?: string) {
  const query = status === undefined ? "" : `&status=${status}`;

  const runs = parseRuns(
    ghJson(
      `repos/${repo}/actions/workflows/${workflow}/runs?branch=main&per_page=50${query}`,
    ),
  );

  return runs;
}

function lastSuccessfulRun(
  repo: string,
  workflow: string,
): RunSummary | undefined {
  return runsFor(repo, workflow, "success")[0];
}

/**
 * Reads the changed files between the last successful deploy's commit and `main` HEAD.
 * @param repo The `owner/name` repository.
 * @param base The last deployed commit.
 * @param head The current `main` HEAD.
 * @returns The changed paths, or null when the comparison cannot be trusted (truncated or unavailable).
 */
function changedSince(
  repo: string,
  base: string,
  head: string,
): string[] | null {
  try {
    const raw: unknown = JSON.parse(
      ghJson(`repos/${repo}/compare/${base}...${head}`),
    );

    const files = compareSchema
      .parse(raw)
      .files.map((file) => file.filename)
      .filter((file) => file.length > 0);

    // The compare API caps its file list; a capped list could hide a `server/` change, so dispatch instead.
    if (files.length >= 300) {
      return null;
    }

    return files;
  } catch {
    return null;
  }
}

function main() {
  const repo = process.env["GITHUB_REPOSITORY"] ?? "";

  if (!repo.includes("/")) {
    throw new Error("set GITHUB_REPOSITORY=owner/name");
  }

  const dryRun = process.argv.includes("--dry-run");
  const headSha = gh(["api", `repos/${repo}/commits/main`, "--jq", ".sha"]);

  const required = REQUIRED_WORKFLOWS.map((workflow) => ({
    runs: runsFor(repo, workflow),
    workflow,
  }));

  const lastDeploy = lastSuccessfulRun(repo, SERVER_DEPLOY_WORKFLOW);

  const changedFiles =
    lastDeploy === undefined
      ? null
      : changedSince(repo, lastDeploy.headSha, headSha);

  const serverMoved =
    lastDeploy === undefined ||
    changedFiles === null ||
    serverChanged(changedFiles);

  const server = {
    changed: serverMoved,
    runs: runsFor(repo, SERVER_DEPLOY_WORKFLOW),
  };

  const decisions = decideSweeps({ headSha, required, server });

  if (decisions.length === 0) {
    process.stdout.write(`main-sweeper: main at ${headSha} has every run\n`);

    return 0;
  }

  for (const decision of decisions) {
    process.stdout.write(
      `main-sweeper: ${decision.workflow}: ${decision.reason}\n`,
    );

    if (!dryRun) {
      gh([
        "api",
        "-X",
        "POST",
        `repos/${repo}/actions/workflows/${decision.workflow}/dispatches`,
        "-f",
        "ref=main",
      ]);
    }
  }

  return 0;
}

if (import.meta.main) {
  process.exitCode = main();
}
