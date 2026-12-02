/**
 * Proof S1 rehearsal: fill real Greenhouse forms up to, never through, Submit (`docs/SPEC.md` §10.3–§10.5, §21).
 *
 * This is a proof runner, not product code. It reads live postings through the Greenhouse HTTP reader, builds the
 * approved plan from a profile's facts, opens the form in Camoufox, fills it, runs the pre-submit diff and takes
 * a screenshot. It never clicks a submit control and it blocks every non-GET request to a Greenhouse host, so a
 * real application can never be sent from a rehearsal machine (§2.8). The owner runs the same code on their own
 * computer with their own profile for the recorded S1 proof.
 *
 * The recorded report is written to the output folder only. It names the company and posting, so it is never
 * committed; screenshots and the report stay in a scratch folder the owner deletes afterwards.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { z } from "zod";

import type { Page, Route } from "playwright-core";

import { greenhouseAdapter } from "../ats/greenhouse/adapter.ts";
import type { AdapterField, AdapterPlan } from "../ats/index.ts";
import { createGreenhouseFormReader } from "../ats/greenhouse/form-reader.ts";
import type { FormReader } from "../prep/form.ts";
import { answerPlan, createFactSource } from "../prep/answer-plan.ts";
import type { AnswerPlan } from "../prep/answer-plan.ts";
import type { QuestionBank } from "../prep/question-bank.ts";
import { memoryQuestionBank } from "../prep/question-bank.ts";

/** One Greenhouse posting the rehearsal fills. */
export interface S1Posting {
  tenant: string;
  postingId: string;
  region: "us" | "eu";
  /** ISO-3166-1 alpha-2 code, used for country-scoped facts (work authorisation, sponsorship). */
  country: string | null;
}

/** The profile a rehearsal fills from. Fake on the devbox; the owner's own facts on the laptop. */
export interface S1Profile {
  facts: Readonly<Record<string, string>>;
  scopedFacts?: Readonly<Record<string, string>> | undefined;
  guesses?:
    | {
        age_18_plus?: boolean | undefined;
        how_did_you_hear?: boolean | undefined;
        preferred_name?: boolean | undefined;
      }
    | undefined;
}

/**
 * The profile file the owner keeps outside the repository (`docs/proofs/S1-fill-only.md`).
 *
 * It holds the same facts the app stores, the path to the resume, and nothing else. Real facts never go into
 * git (§2.7), so the file lives in the owner's home folder, not in the checkout.
 */
export const S1ProfileFileSchema = z.object({
  facts: z.record(z.string(), z.string()),
  guesses: z
    .object({
      age_18_plus: z.boolean().optional(),
      how_did_you_hear: z.boolean().optional(),
      preferred_name: z.boolean().optional(),
    })
    .optional(),
  resume: z.string().min(1),
  scopedFacts: z.record(z.string(), z.string()).optional(),
});

export type S1ProfileFile = z.infer<typeof S1ProfileFileSchema>;

/**
 * Parses a profile file.
 *
 * @param text The file's JSON.
 * @returns The profile and the resume path it names.
 * @throws {z.ZodError} When a value is missing or not a string.
 */
export function parseS1Profile(text: string) {
  const parsed = S1ProfileFileSchema.parse(JSON.parse(text));

  return {
    profile: {
      facts: parsed.facts,
      guesses: parsed.guesses,
      scopedFacts: parsed.scopedFacts,
    },
    resumePath: parsed.resume,
  };
}

/** The approved resume uploaded on every form. */
export interface S1Resume {
  filename: string;
  bytes: Uint8Array<ArrayBuffer>;
}

/** Why one rehearsal could not be completed. */
export interface S1FormError {
  message: string;
  stage: "read" | "open" | "fill" | "verify" | "screenshot";
}

/** What the pre-submit diff found, grouped the way the proof asks for it. */
export interface S1FieldTally {
  correct: number;
  wrong: number;
  /** Required fields the plan never answered (an unknown question or a missing fact). */
  missed: string[];
}

/** The submit guard's observations: all of these must stay at zero. */
export interface S1GuardReport {
  submitClicks: number;
  submitEvents: number;
  blockedRequests: string[];
}

/** Hidden-window evidence: a throttled page is the failure §4.1 warns about. */
export interface S1WindowReport {
  visibilityState: string;
  hidden: boolean;
  hasFocus: boolean;
  timerDriftMs: number;
  screenX: number;
  screenY: number;
  outerWidth: number;
  outerHeight: number;
}

export interface S1FormReport {
  posting: S1Posting;
  url: string;
  formFields: number;
  filled: number;
  skipped: number;
  failures: readonly string[];
  verification: {
    outcome: string;
    captcha: { present: boolean; provider: string | null };
    problems: readonly {
      kind: string;
      label: string;
      fieldName: string | null;
      answer: string | null;
      unexpected: boolean;
    }[];
  };
  fields: S1FieldTally;
  timing: {
    readMs: number;
    fillMs: number;
    verifyMs: number;
    totalMs: number;
  };
  window: S1WindowReport | null;
  guard: S1GuardReport;
  screenshot: string | null;
  error: S1FormError | null;
}

export interface S1Report {
  kind: "s1-fill-only";
  at: string;
  forms: S1FormReport[];
  /** True only when every form filled, verified without a real problem, and never attempted a submit. */
  passed: boolean;
}

declare global {
  /** Installed by `SUBMIT_GUARD_SCRIPT` before the page's own scripts run. */
  var overtureS1Guard:
    { submitClicks: number; submitEvents: number } | undefined;
}

/** The hosts a Greenhouse form posts to. Resume uploads go to the board's S3 bucket instead. */
export const GREENHOUSE_HOST_PATTERNS = [
  "**/*greenhouse.io/**",
  "**/*greenhouse.com/**",
] as const;

/** The driver the rehearsal needs; the Camoufox driver implements it. */
export interface S1Driver {
  open: (url: string) => Promise<Page>;
  close: () => Promise<void>;
}

export interface S1Options {
  profile: S1Profile;
  resume: S1Resume | null;
  postings: readonly S1Posting[];
  outDir: string;
  driver: S1Driver;
  reader?: FormReader;
  currentYear?: number;
  /** Injectable for tests; defaults to the real clock. */
  now?: () => Date;
}

/**
 * Parses the Greenhouse posting URLs a person copies from a job page.
 *
 * Accepts the job page (`/<token>/jobs/<id>`), the embed form (`/embed/job_app?for=<token>&token=<id>`) and the
 * API page, on the US or EU host.
 *
 * @param url One posting URL.
 * @returns The posting, or null when the URL is not a Greenhouse posting.
 */
export function greenhousePostingFromUrl(url: string): S1Posting | null {
  let parsed: URL;

  try {
    parsed = new URL(url);
  } catch {
    return null;
  }

  const region = /(?:^|\.)eu\.greenhouse\.io$/u.test(parsed.hostname)
    ? "eu"
    : "us";

  if (!/(?:^|\.)greenhouse\.(?:io|com)$/u.test(parsed.hostname)) {
    return null;
  }

  const embedToken = parsed.searchParams.get("for");
  const embedJob = parsed.searchParams.get("token");

  if (parsed.pathname.startsWith("/embed/job_app")) {
    return embedToken === null || embedJob === null
      ? null
      : { country: null, postingId: embedJob, region, tenant: embedToken };
  }

  const match = /^\/(?<tenant>[^/]+)\/jobs\/(?<job>\d+)/u.exec(parsed.pathname);

  return match?.groups === undefined
    ? null
    : {
        country: null,
        postingId: match.groups["job"] ?? "",
        region,
        tenant: match.groups["tenant"] ?? "",
      };
}

/**
 * Whether one request would send a real application.
 *
 * Every non-GET/HEAD/OPTIONS request to a Greenhouse host is blocked during a rehearsal, so a filler bug or an
 * implicit Enter-key submit can never reach a board. Resume uploads go to the board's S3 bucket, not to a
 * Greenhouse host, so they still work.
 *
 * @param url The request URL.
 * @param method The request method.
 * @returns True when the request must be blocked.
 */
export function isGreenhouseSubmitRequest(url: string, method: string) {
  const upper = method.toUpperCase();

  if (upper === "GET" || upper === "HEAD" || upper === "OPTIONS") {
    return false;
  }

  try {
    return /(?:^|\.)greenhouse\.(?:io|com)$/u.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

/**
 * The page-side guard. It records any click on a submit control and any form submit, and cancels both.
 *
 * Kept as source text because it must be installed before the page's own scripts run.
 */
export const SUBMIT_GUARD_SCRIPT = String.raw`(() => {
  window.overtureS1Guard = { submitClicks: 0, submitEvents: 0 };
  const submitControl = (target) =>
    target instanceof Element &&
    target.closest(
      'button[type="submit"], input[type="submit"], form button:not([type]), a[class*="submit" i], button[class*="submit" i], input[class*="submit" i], button[data-testid*="submit" i], a[data-testid*="submit" i]',
    ) !== null;

  document.addEventListener(
    "click",
    (event) => {
      if (submitControl(event.target)) {
        window.overtureS1Guard.submitClicks += 1;
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    },
    true,
  );

  document.addEventListener(
    "submit",
    (event) => {
      window.overtureS1Guard.submitEvents += 1;
      event.preventDefault();
      event.stopImmediatePropagation();
    },
    true,
  );
})();`;

/**
 * Turns the approved plan into the adapter's fill plan.
 *
 * @param input The form, the answer plan and the approved resume.
 * @returns The plan the filler writes.
 */
export function adapterPlanFor(input: {
  url: string;
  plan: AnswerPlan;
  resume: S1Resume | null;
}): AdapterPlan {
  const fields: AdapterField[] = input.plan.fields.map((planned) => ({
    answer: planned.value,
    fieldName: planned.field.fieldName,
    fieldType: planned.field.fieldType,
    label: planned.field.label,
    options: [...planned.field.options],
    required: planned.field.required,
  }));

  return {
    fields,
    resume:
      input.resume === null
        ? null
        : {
            bytes: input.resume.bytes,
            fieldName: null,
            filename: input.resume.filename,
          },
    url: input.url,
  };
}

/**
 * Groups the diff into correct, wrong and missed answers.
 *
 * @param plan The approved plan.
 * @param problems Every problem the pre-submit diff reported.
 * @returns The counts the report shows.
 */
export function tallyFields(
  plan: AdapterPlan,
  problems: readonly {
    kind: string;
    answer: string | null;
    fieldName: string | null;
  }[],
): S1FieldTally {
  const wrong = problems.filter(
    (problem) =>
      problem.kind !== "unexpected_required" &&
      !(problem.kind === "answer_missing" && problem.answer === null),
  ).length;

  const missed = problems.flatMap((problem) =>
    problem.kind === "unexpected_required"
      ? [problem.fieldName ?? "(unnamed)"]
      : [],
  );

  const blankRequired = plan.fields.filter(
    (field) =>
      field.required &&
      (field.answer === null || field.answer === "") &&
      // A resume is carried as a file, not an answer, so its blank answer is not a miss.
      !(field.fieldType === "file" && plan.resume !== null),
  );

  for (const field of blankRequired) {
    const name = field.fieldName ?? field.label;

    if (!missed.includes(name)) {
      missed.push(name);
    }
  }

  return {
    correct: Math.max(0, plan.fields.length - wrong - blankRequired.length),
    missed,
    wrong,
  };
}

const windowReport = async (page: Page): Promise<S1WindowReport | null> => {
  try {
    return await page.evaluate(async () => {
      const started = Date.now();

      await new Promise((resolve) => {
        setTimeout(resolve, 120);
      });

      return {
        hasFocus: document.hasFocus(),
        hidden: document.hidden,
        outerHeight: window.outerHeight,
        outerWidth: window.outerWidth,
        screenX: window.screenX,
        screenY: window.screenY,
        timerDriftMs: Date.now() - started - 120,
        visibilityState: document.visibilityState,
      };
    });
  } catch {
    return null;
  }
};

const guardReport = async (page: Page): Promise<S1GuardReport | null> => {
  try {
    return await page.evaluate(() => {
      const state = globalThis.overtureS1Guard;

      return {
        blockedRequests: [],
        submitClicks: state?.submitClicks ?? 0,
        submitEvents: state?.submitEvents ?? 0,
      };
    });
  } catch {
    return null;
  }
};

/**
 * Runs one fill-only rehearsal across every posting.
 *
 * @param options The profile, postings, output folder and driver.
 * @returns The report, also written to `outDir`.
 */
export async function runS1FillOnly(options: S1Options): Promise<S1Report> {
  mkdirSync(options.outDir, { recursive: true });

  const reader = options.reader ?? createGreenhouseFormReader();
  const bank: QuestionBank = memoryQuestionBank();
  const at = (options.now ?? (() => new Date()))();
  const currentYear = options.currentYear ?? at.getUTCFullYear();

  const guesses = {
    age_18_plus: options.profile.guesses?.age_18_plus ?? true,
    how_did_you_hear: options.profile.guesses?.how_did_you_hear ?? true,
    preferred_name: options.profile.guesses?.preferred_name ?? true,
  };

  const forms: S1FormReport[] = [];

  const runAt = async (index: number): Promise<void> => {
    const posting = options.postings[index];

    if (posting === undefined) {
      return;
    }

    const started = Date.now();
    const url = `https://${posting.region === "eu" ? "job-boards.eu.greenhouse.io" : "job-boards.greenhouse.io"}/embed/job_app?for=${encodeURIComponent(posting.tenant)}&token=${encodeURIComponent(posting.postingId)}`;

    const base: S1FormReport = {
      error: null,
      failures: [],
      fields: { correct: 0, missed: [], wrong: 0 },
      filled: 0,
      formFields: 0,
      guard: { blockedRequests: [], submitClicks: 0, submitEvents: 0 },
      posting,
      screenshot: null,
      skipped: 0,
      timing: { fillMs: 0, readMs: 0, totalMs: 0, verifyMs: 0 },
      url,
      verification: {
        captcha: { present: false, provider: null },
        outcome: "not_run",
        problems: [],
      },
      window: null,
    };

    const finish = () => {
      base.timing.totalMs = Date.now() - started;
      forms.push(base);
    };

    const fail = (stage: S1FormError["stage"], error: string | Error) => {
      base.error = {
        message: error instanceof Error ? error.message : error,
        stage,
      };
      finish();
    };

    try {
      const readStart = Date.now();

      const read = await reader.read({
        postingId: posting.postingId,
        tenant: posting.tenant,
      });

      base.timing.readMs = Date.now() - readStart;

      if (read.kind !== "questions") {
        fail("read", read.detail);

        await runAt(index + 1);

        return;
      }

      base.formFields = read.plan.fields.length;

      const plan = await answerPlan({
        bank,
        currentYear,
        facts: createFactSource({
          scoped: new Map(Object.entries(options.profile.scopedFacts ?? {})),
          values: options.profile.facts,
        }),
        fields: read.plan.fields,
        guesses,
        job: { countryCode: posting.country, currency: null },
        mapper: null,
      });

      const adapterPlan = adapterPlanFor({
        plan,
        resume: options.resume,
        url,
      });

      // Start on a blank page so the guard is in place before the board's first request.
      const page = await options.driver.open("about:blank");
      const blocked: string[] = [];

      // Only Greenhouse hosts are intercepted, so the board's own assets still load at full speed; a
      // submission always goes to one of these hosts.
      const guardRoute = async (route: Route) => {
        const request = route.request();

        if (isGreenhouseSubmitRequest(request.url(), request.method())) {
          blocked.push(`${request.method()} ${request.url()}`);
          await route.abort("blockedbyclient");

          return;
        }

        await route.continue();
      };

      await Promise.all(
        GREENHOUSE_HOST_PATTERNS.map(
          async (pattern) => await page.route(pattern, guardRoute),
        ),
      );

      await page.addInitScript(SUBMIT_GUARD_SCRIPT);
      await page.goto(url, { timeout: 60_000, waitUntil: "domcontentloaded" });

      const fillStart = Date.now();
      const filled = await greenhouseAdapter.fill(page, adapterPlan);
      base.timing.fillMs = Date.now() - fillStart;

      const verifyStart = Date.now();
      const verified = await greenhouseAdapter.verify(page, adapterPlan);
      base.timing.verifyMs = Date.now() - verifyStart;

      base.filled = filled.filled;
      base.skipped = filled.skipped;
      base.failures = filled.failures.map(
        (failure) => failure.fieldName ?? failure.label,
      );
      base.verification = {
        captcha: verified.captcha,
        outcome: verified.outcome,
        problems: verified.problems.map((problem) => ({
          answer: problem.answer,
          fieldName: problem.fieldName,
          kind: problem.kind,
          label: problem.label,
          unexpected: problem.unexpected,
        })),
      };
      base.fields = tallyFields(adapterPlan, verified.problems);
      base.window = await windowReport(page);

      const pageGuard = await guardReport(page);

      base.guard = {
        blockedRequests: blocked,
        submitClicks: pageGuard?.submitClicks ?? 0,
        submitEvents: pageGuard?.submitEvents ?? 0,
      };

      const screenshot = join(
        options.outDir,
        `s1-${String(index + 1).padStart(2, "0")}-${posting.tenant}-${posting.postingId}.png`,
      );

      try {
        await page.screenshot({ fullPage: true, path: screenshot });
        base.screenshot = screenshot;
      } catch (error) {
        base.error = {
          message: error instanceof Error ? error.message : String(error),
          stage: "screenshot",
        };
      }

      finish();
    } catch (error) {
      fail("open", error instanceof Error ? error : String(error));
    }

    await runAt(index + 1);
  };

  await runAt(0);

  const passed = forms.every(
    (form) =>
      form.error === null &&
      form.verification.outcome === "ok" &&
      form.guard.blockedRequests.length === 0 &&
      form.guard.submitClicks === 0 &&
      form.guard.submitEvents === 0,
  );

  const report: S1Report = {
    at: at.toISOString(),
    forms,
    kind: "s1-fill-only",
    passed,
  };

  writeFileSync(
    join(options.outDir, "s1-report.json"),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  writeFileSync(join(options.outDir, "s1-report.md"), summaryMarkdown(report));

  return report;
}

/**
 * Renders the report as the short summary the owner records.
 *
 * @param report The rehearsal report.
 * @returns Markdown for the terminal and the output folder.
 */
export function summaryMarkdown(report: S1Report): string {
  const lines = [
    `# S1 fill-only rehearsal — ${report.passed ? "PASS" : "ATTENTION"}`,
    "",
    `At ${report.at}`,
    "",
    "| Posting | Filled | Correct | Wrong | Missed | Diff | Captcha | Submit clicks | Blocked | Time |",
    "|---|---|---|---|---|---|---|---|---|---|",
  ];

  for (const form of report.forms) {
    lines.push(
      `| ${form.posting.tenant}/${form.posting.postingId} | ${String(form.filled)} | ${String(form.fields.correct)} | ${String(form.fields.wrong)} | ${String(form.fields.missed.length)} | ${form.error === null ? form.verification.outcome : `error at ${form.error.stage}`} | ${form.verification.captcha.present ? (form.verification.captcha.provider ?? "yes") : "no"} | ${String(form.guard.submitClicks)} | ${String(form.guard.blockedRequests.length)} | ${String(Math.round(form.timing.totalMs / 1000))}s |`,
    );
  }

  lines.push(
    "",
    report.passed
      ? "No submit control was clicked and no request was blocked."
      : "One or more forms need attention: read the per-form detail in s1-report.json.",
    "",
  );

  return lines.join("\n");
}
