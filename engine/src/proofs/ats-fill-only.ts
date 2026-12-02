/**
 * The fill-only rehearsal for every ATS family (`docs/SPEC.md` §10.2–§10.5, §21 M3).
 *
 * The owner's S1 proof began on Greenhouse. This is the same rehearsal for any supported family: read the live
 * posting's form through the engine's own reader, build the approved plan from a profile's facts (no AI), open the
 * form in Camoufox, fill it, run the pre-submit diff, screenshot it and stop. It never clicks a submit control and
 * it blocks a submitting navigation to the board, so a real application can never leave the machine (§2.8).
 *
 * The report stays in the output folder: it names the company and the posting, so it is never committed.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { Page, Route } from "playwright-core";

import type { Ats } from "@overture/shared/ats";

import type { AdapterField } from "../ats/index.ts";
import { adapterFor } from "../ats/index.ts";
import type { AtsPosting } from "./ats-posting.ts";
import { ATS_BOARD_DOMAIN, familyForHost } from "../sources/ats-hosts.ts";
import { identifyPostingUrl } from "../sources/identity.ts";
import { answerPlan, createFactSource } from "../prep/answer-plan.ts";
import type { FormRead, FormReader } from "../prep/form.ts";
import { memoryQuestionBank } from "../prep/question-bank.ts";
import type { S1Driver, S1Profile, S1Resume } from "./s1-fill-only.ts";
import {
  adapterPlanFor,
  SUBMIT_GUARD_SCRIPT,
  tallyFields,
} from "./s1-fill-only.ts";

/** One form's field inventory, as the report records it. */
export interface AtsFormFields {
  total: number;
  required: number;
  files: number;
  /** How many controls of each kind the read found; an unseen kind is visible here first. */
  kinds: Readonly<Record<string, number>>;
  /** Required controls with no approved answer, by label or name. */
  missed: readonly string[];
}

/** What the guard saw; all of these must stay at zero. */
export interface AtsGuardReport {
  submitClicks: number;
  submitEvents: number;
  blockedRequests: readonly string[];
}

export interface AtsFormReport {
  posting: AtsPosting;
  url: string;
  readPath: string | null;
  readDetail: string | null;
  fields: AtsFormFields;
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
  tally: { correct: number; wrong: number; missed: readonly string[] };
  guard: AtsGuardReport;
  screenshot: string | null;
  error: {
    stage: "read" | "open" | "fill" | "verify" | "screenshot";
    message: string;
  } | null;
  seconds: number;
}

export interface AtsFillReport {
  kind: "ats-fill-only";
  at: string;
  forms: AtsFormReport[];
  /** True only when every form read, filled without a wrong answer, and never attempted a submit. */
  passed: boolean;
}

export interface AtsFillOptions {
  driver: S1Driver;
  postings: readonly AtsPosting[];
  profile: S1Profile;
  resume: S1Resume | null;
  outDir: string;
  reader?: FormReader;
  currentYear?: number;
  now?: () => Date;
}

/**
 * Parses one posting URL into the coordinates the engine's readers take.
 *
 * @param url A live posting URL.
 * @param family The family, when the URL lives on the employer's own domain.
 * @returns The posting, or null when the host names no supported family.
 */
export function atsPostingFromUrl(
  url: string,
  family?: Ats,
): AtsPosting | null {
  let parsed: URL;

  try {
    parsed = new URL(url);
  } catch {
    return null;
  }

  const declared = family ?? familyForHost(parsed.hostname) ?? undefined;

  if (declared === undefined) {
    return null;
  }

  const identity = identifyPostingUrl(url, {
    boardToken: "",
    family: declared,
  });

  return identity === null
    ? null
    : {
        ats: identity.ats,
        country: null,
        postingId: identity.postingId,
        tenant: identity.tenant,
        url,
      };
}

/**
 * Whether one request would submit an application.
 *
 * Only a navigation to the board is a submit; the board's own upload and parse calls stay allowed so the
 * rehearsal proves the resume actually landed. The page guard still cancels any click on a submit control.
 *
 * @param input The request URL, method, whether it navigates, and the hosts that belong to the board.
 * @returns True when the request must be blocked.
 */
export function isSubmitNavigation(input: {
  url: string;
  method: string;
  isNavigation: boolean;
  hosts: readonly string[];
}): boolean {
  const method = input.method.toUpperCase();

  if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
    return false;
  }

  if (!input.isNavigation) {
    return false;
  }

  let host: string;

  try {
    host = new URL(input.url).hostname;
  } catch {
    return false;
  }

  return input.hosts.some(
    (candidate) => host === candidate || host.endsWith(`.${candidate}`),
  );
}

const isBlank = (field: AdapterField) =>
  field.answer === null || field.answer.trim() === "";

/**
 * Runs one fill-only rehearsal across every posting.
 *
 * @param options The profile, postings, output folder and driver.
 * @returns The report, also written to `outDir`.
 */
export async function runAtsFillOnly(
  options: AtsFillOptions,
): Promise<AtsFillReport> {
  mkdirSync(options.outDir, { recursive: true });

  const reader =
    options.reader ??
    (await import("../ats/readers.ts")).createEngineFormReaders({
      browser: null,
    });

  const bank = memoryQuestionBank();
  const at = (options.now ?? (() => new Date()))();
  const currentYear = options.currentYear ?? at.getUTCFullYear();

  const guesses = {
    age_18_plus: options.profile.guesses?.age_18_plus ?? true,
    how_did_you_hear: options.profile.guesses?.how_did_you_hear ?? true,
    preferred_name: options.profile.guesses?.preferred_name ?? false,
  };

  const forms: AtsFormReport[] = [];

  const runPosting = async (
    posting: AtsPosting,
    index: number,
  ): Promise<AtsFormReport> => {
    const started = Date.now();
    let read: FormRead;

    try {
      read = await reader.read({
        ats: posting.ats,
        postingId: posting.postingId,
        tenant: posting.tenant,
        url: posting.url,
      });
    } catch (error) {
      read = {
        detail: error instanceof Error ? error.message : String(error),
        kind: "unavailable",
      };
    }

    let readDetail: string | null = null;

    if (read.kind === "unavailable") {
      readDetail = read.detail;
    } else if (read.kind === "person_required") {
      readDetail = read.gate.detail;
    }

    const base: AtsFormReport = {
      error: null,
      failures: [],
      fields: { files: 0, kinds: {}, missed: [], required: 0, total: 0 },
      filled: 0,
      guard: { blockedRequests: [], submitClicks: 0, submitEvents: 0 },
      posting,
      readDetail,
      readPath: read.kind === "questions" ? read.plan.readPath : null,
      screenshot: null,
      seconds: 0,
      skipped: 0,
      tally: { correct: 0, missed: [], wrong: 0 },
      url: posting.url,
      verification: {
        captcha: { present: false, provider: null },
        outcome: "not_run",
        problems: [],
      },
    };

    if (read.kind !== "questions") {
      base.error = {
        message:
          read.kind === "person_required" ? read.gate.detail : read.detail,
        stage: "read",
      };
      base.seconds = (Date.now() - started) / 1000;

      return base;
    }

    const kinds: Record<string, number> = {};
    let required = 0;
    let files = 0;

    for (const field of read.plan.fields) {
      kinds[field.fieldType] = (kinds[field.fieldType] ?? 0) + 1;
      required += field.required ? 1 : 0;
      files += field.fieldType === "file" ? 1 : 0;
    }

    base.fields = {
      files,
      kinds,
      missed: [],
      required,
      total: read.plan.fields.length,
    };

    const plan = await answerPlan({
      bank,
      currentYear,
      facts: createFactSource({
        scoped: new Map(Object.entries(options.profile.scopedFacts ?? {})),
        values: options.profile.facts,
      }),
      fields: read.plan.fields,
      guesses,
      job: { countryCode: posting.country ?? null, currency: null },
      mapper: null,
    });

    const adapterPlan = adapterPlanFor({
      plan,
      resume: options.resume,
      url: posting.url,
    });

    const adapter = adapterFor(posting.ats);

    if (adapter === null) {
      base.error = { message: `no ${posting.ats} adapter`, stage: "fill" };
      base.seconds = (Date.now() - started) / 1000;

      return base;
    }

    let page: Page;

    try {
      page = await options.driver.open("about:blank");
    } catch (error) {
      base.error = {
        message: error instanceof Error ? error.message : String(error),
        stage: "open",
      };
      base.seconds = (Date.now() - started) / 1000;

      return base;
    }

    const hosts = [
      new URL(posting.url).hostname,
      ATS_BOARD_DOMAIN[posting.ats],
    ];

    const blocked: string[] = [];

    const guardRoute = async (route: Route) => {
      const request = route.request();

      if (
        isSubmitNavigation({
          hosts,
          isNavigation: request.isNavigationRequest(),
          method: request.method(),
          url: request.url(),
        })
      ) {
        blocked.push(`${request.method()} ${request.url()}`);
        await route.abort("blockedbyclient");

        return;
      }

      await route.continue();
    };

    await page.route("**/*", guardRoute);
    await page.addInitScript(SUBMIT_GUARD_SCRIPT);

    try {
      await page.goto(posting.url, {
        timeout: 60_000,
        waitUntil: "domcontentloaded",
      });
    } catch (error) {
      base.error = {
        message: error instanceof Error ? error.message : String(error),
        stage: "open",
      };
    }

    if (base.error === null) {
      try {
        const filled = await adapter.fill(page, adapterPlan);

        base.filled = filled.filled;
        base.skipped = filled.skipped;
        base.failures = filled.failures.map(
          (failure) => failure.fieldName ?? failure.label,
        );

        const verified = await adapter.verify(page, adapterPlan);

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
        base.tally = tallyFields(adapterPlan, verified.problems);

        const blankRequired = adapterPlan.fields.filter(
          (field) =>
            field.required &&
            isBlank(field) &&
            !(field.fieldType === "file" && adapterPlan.resume !== null),
        );

        base.fields = {
          ...base.fields,
          missed: blankRequired.map((field) => field.fieldName ?? field.label),
        };
      } catch (error) {
        base.error = {
          message: error instanceof Error ? error.message : String(error),
          stage: "fill",
        };
      }
    }

    const guardState = await page
      .evaluate(() => {
        const state = globalThis.overtureS1Guard;

        return {
          submitClicks: state?.submitClicks ?? 0,
          submitEvents: state?.submitEvents ?? 0,
        };
      })
      .catch(() => ({ submitClicks: 0, submitEvents: 0 }));

    base.guard = { ...guardState, blockedRequests: blocked };

    const screenshot = join(
      options.outDir,
      `ats-${String(index + 1).padStart(2, "0")}-${posting.ats}-${posting.postingId}.png`,
    );

    try {
      await page.screenshot({ fullPage: true, path: screenshot });
      base.screenshot = screenshot;
    } catch (error) {
      base.error ??= {
        message: error instanceof Error ? error.message : String(error),
        stage: "screenshot",
      };
    }

    base.seconds = (Date.now() - started) / 1000;

    return base;
  };

  const runAt = async (index: number): Promise<void> => {
    const posting = options.postings[index];

    if (posting === undefined) {
      return;
    }

    forms.push(await runPosting(posting, index));

    await runAt(index + 1);
  };

  await runAt(0);

  const passed = forms.every(
    (form) =>
      form.error === null &&
      form.readPath !== null &&
      form.tally.wrong === 0 &&
      form.guard.blockedRequests.length === 0 &&
      form.guard.submitClicks === 0 &&
      form.guard.submitEvents === 0,
  );

  const report: AtsFillReport = {
    at: at.toISOString(),
    forms,
    kind: "ats-fill-only",
    passed,
  };

  writeFileSync(
    join(options.outDir, "ats-report.json"),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  writeFileSync(
    join(options.outDir, "ats-report.md"),
    atsSummaryMarkdown(report),
  );

  return report;
}

/**
 * Renders the report as the short summary the owner records.
 *
 * @param report The rehearsal report.
 * @returns Markdown for the terminal and the output folder.
 */
export function atsSummaryMarkdown(report: AtsFillReport): string {
  const lines = [
    `# ATS fill-only rehearsal — ${report.passed ? "PASS" : "ATTENTION"}`,
    "",
    `At ${report.at}`,
    "",
    "| Family | Posting | Fields | Filled | Correct | Wrong | Missed | Diff | Captcha | Submit clicks | Blocked | Time |",
    "|---|---|---|---|---|---|---|---|---|---|---|---|",
  ];

  for (const form of report.forms) {
    lines.push(
      `| ${form.posting.ats} | ${new URL(form.url).hostname} | ${String(form.fields.total)} | ${String(form.filled)} | ${String(form.tally.correct)} | ${String(form.tally.wrong)} | ${String(form.fields.missed.length)} | ${form.error === null ? form.verification.outcome : `error at ${form.error.stage}`} | ${form.verification.captcha.present ? (form.verification.captcha.provider ?? "yes") : "no"} | ${String(form.guard.submitClicks)} | ${String(form.guard.blockedRequests.length)} | ${String(Math.round(form.seconds))}s |`,
    );
  }

  lines.push(
    "",
    report.passed
      ? "No submit control was clicked, no submitting navigation left the machine, and no answer was wrong."
      : "One or more forms need attention: read the per-form detail in ats-report.json.",
    "",
  );

  return lines.join("\n");
}
