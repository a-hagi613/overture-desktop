/**
 * Guards for the tag release workflow (`docs/SPEC.md` §20, the updater feed in `latest.json`).
 *
 * The updater only works if every platform's installer lands in one release and one `latest.json`. These tests pin
 * the wiring that makes that true: one shared draft release for both matrix jobs, and an app bundle built on macOS
 * so the updater has a `.app.tar.gz` and its signature.
 */

import { describe, expect, test } from "bun:test";

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { z } from "zod";

const ROOT = join(import.meta.dirname, "..", "..");

const StepSchema = z
  .object({
    name: z.string().optional(),
    uses: z.string().optional(),
    run: z.string().optional(),
    with: z.record(z.string(), z.unknown()).optional(),
    env: z.record(z.string(), z.unknown()).optional(),
  })
  .loose();

const JobSchema = z
  .object({
    needs: z.union([z.string(), z.array(z.string())]).optional(),
    outputs: z.record(z.string(), z.string()).optional(),
    concurrency: z.object({ group: z.string() }).loose().optional(),
    permissions: z.record(z.string(), z.string()).optional(),
    strategy: z
      .object({
        matrix: z.object({
          include: z.array(
            z.object({ os: z.string(), bundles: z.string().optional() }),
          ),
        }),
      })
      .optional(),
    steps: z.array(StepSchema),
  })
  .loose();

const WorkflowSchema = z
  .object({
    jobs: z.record(z.string(), JobSchema),
  })
  .loose();

/**
 * A GitHub Actions expression, written the way the workflow file writes it.
 * @param inner The expression inside the braces.
 * @returns The full `${{ ... }}` text.
 */
function expression(inner: string): string {
  return `\${{ ${inner} }}`;
}

/**
 * Reads and parses the release workflow.
 * @returns The parsed workflow, validated against the shape the guards read.
 */
function releaseWorkflow(): z.infer<typeof WorkflowSchema> {
  const text = readFileSync(
    join(ROOT, ".github/workflows/release.yml"),
    "utf8",
  );

  return WorkflowSchema.parse(Bun.YAML.parse(text));
}

/**
 * The steps that run tauri-action (the Windows and macOS upload steps).
 * @param job A workflow job.
 * @returns The tauri-action steps of that job.
 */
function tauriSteps(job: z.infer<typeof JobSchema>) {
  return job.steps.filter((step) =>
    (step.uses ?? "").startsWith("tauri-apps/tauri-action"),
  );
}

describe("tag release workflow", () => {
  test("one job creates the draft release once and exposes its id", () => {
    const { jobs } = releaseWorkflow();
    const { draft } = jobs;

    expect(draft).toBeDefined();
    expect(draft?.outputs?.release_id).toBe(
      expression("steps.draft.outputs.release_id"),
    );

    const releaseCreates = draft?.steps.filter((step) =>
      (step.name ?? "").toLowerCase().includes("draft"),
    );

    expect(releaseCreates?.length).toBeGreaterThan(0);
  });

  test("the draft job takes the release id from the create response, not a lagging list lookup", () => {
    const { jobs } = releaseWorkflow();

    const runs: string[] = (jobs.draft?.steps ?? []).map(
      (step) => step.run ?? "",
    );

    const script = runs.join("\n");

    expect(script).toMatch(/-X POST "repos\/\$\{GH_REPO\}\/releases"/u);
    expect(script).toMatch(
      /release_id="\$\(gh api -X POST[\s\S]*--jq '\.id'\)"/u,
    );
    expect(script).not.toContain("gh release create");
  });

  test("both platform jobs wait for the draft and upload to its one releaseId", () => {
    const { jobs } = releaseWorkflow();
    const { release } = jobs;

    expect(release).toBeDefined();
    expect(release?.needs).toBe("draft");

    const uploads = release === undefined ? [] : tauriSteps(release);

    expect(uploads.length).toBeGreaterThan(0);

    for (const upload of uploads) {
      expect(upload.with?.releaseId).toBe(
        expression("needs.draft.outputs.release_id"),
      );
      expect(upload.with?.releaseDraft).toBeUndefined();
    }
  });

  test("macOS builds the app bundle as well as the dmg, so the updater gets Overture.app.tar.gz", () => {
    const { jobs } = releaseWorkflow();

    const macos = jobs.release?.strategy?.matrix.include.find((entry) =>
      entry.os.startsWith("macos"),
    );

    expect(macos).toBeDefined();

    const bundles = (macos?.bundles ?? "")
      .split(",")
      .map((item) => item.trim());

    expect(bundles).toContain("app");
    expect(bundles).toContain("dmg");
  });

  test("the two platform uploads never run at the same time, so latest.json keeps both platforms", () => {
    const { jobs } = releaseWorkflow();
    const concurrency = jobs.release?.concurrency;

    expect(concurrency).toBeDefined();

    expect(concurrency?.group).toContain(expression("github.ref_name"));
  });

  test("a final job checks the uploaded latest.json lists windows-x86_64 and darwin-aarch64", () => {
    const { jobs } = releaseWorkflow();
    const verify = jobs["verify-latest-json"];

    expect(verify).toBeDefined();
    expect(verify?.needs).toBe("release");

    const text = JSON.stringify(verify?.steps);

    expect(text).toContain("windows-x86_64");
    expect(text).toContain("darwin-aarch64");
  });

  test("the latest.json check can see the release while it is still a draft", () => {
    const { jobs } = releaseWorkflow();

    // GitHub shows a draft release only to a token with push access, so a read-only token fails with
    // "release not found" until somebody publishes (v0.1.6). The one job gets that scope and nothing else.
    expect(jobs["verify-latest-json"]?.permissions).toEqual({
      contents: "write",
    });
  });
});
