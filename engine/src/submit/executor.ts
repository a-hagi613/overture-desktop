/**
 * The submit executor (`docs/SPEC.md` §6, §10.1–§10.7, §11.2, §16).
 *
 * The executor takes one approved application at a time, all the way from `queued` to `submitted`, `confirmed`
 * or `maybe_submitted`:
 *
 * `approved → queued → filling` (open the page, fill with the adapter) `→ verifying` (re-read the live form and
 * diff it against the approved hash) `→ quota claim → submitting` (click Submit) `→ submitted → confirmed`.
 *
 * It never fills a page it has not checked against the hard fixture guard, never submits with a non-empty diff,
 * never submits without a server quota claim, and never retries a `submitting` application blindly: a crash or an
 * unknown result ends in `maybe_submitted`. A captcha parks the application in `needs_you`, keeps the page open
 * for Live view take-over, and resumes on a later tick once the user solves it and hands back.
 *
 * Every value the engine writes is a state, an id, a field name or a byte count. Answer values only ever live in
 * the encrypted answers, the encrypted dossier and the page itself.
 */

import { and, eq, inArray } from "drizzle-orm";

import type { ApplicationAnswer } from "@overture/shared/api";
import type { Ats } from "@overture/shared/ats";
import {
  applications,
  companies,
  events,
  jobs,
} from "@overture/shared/db/desktop-schema";
import type { ApplicationState } from "@overture/shared/state-machine";
import { APPLICATION_STATES } from "@overture/shared/state-machine";

import type {
  AdapterPersonGate,
  AdapterPlan,
  AtsAdapter,
  AdapterField,
  AdapterVerification,
} from "../ats/index.ts";
import type { BrowserDriver } from "@overture/shared/browser-driver";
import type { Page } from "playwright-core";
import { isAts } from "@overture/shared/ats";
import type { Clock } from "../core/clock.ts";
import type { ApplicationService } from "../core/applications.ts";
import type { PacingService } from "../core/pacing.ts";
import type { EngineStore } from "../core/store.ts";
import { readAnswers } from "../core/answers.ts";
import type { EngineDatabase } from "../db/open.ts";
import type { Vault } from "../db/crypto.ts";
import type { Logger } from "../obs/logger.ts";
import type { LiveViewHub } from "./live-view.ts";
import type { QuotaClient } from "./quota.ts";
import { quotaOutcomeLabel } from "./quota.ts";
import type { SubmitSafety } from "./safety.ts";
import { refusalSummary } from "./safety.ts";
import type { ArtifactWriter, SavedArtifact } from "./artifacts.ts";
import type { DossierWriter, DossierField } from "./dossier.ts";
import type { StoredResumeFile } from "../prep/resume-file.ts";
import { describeDiff, preSubmitDiff } from "./diff.ts";
import { captureMaskedScreenshot, clickSubmit } from "./submit-click.ts";

/** What one executor wake did; the scheduler only needs the core three. */
export type SubmitRunResult = "submitted" | "needs_you" | "none";

/** The session kept open while the user solves a captcha or holds the wheel (§10.5, §10.6). */
interface LiveSession {
  applicationId: string;
  driver: BrowserDriver;
  page: Page;
  phase: "pre_fill" | "post_fill";
  plan: AdapterPlan;
  adapter: AtsAdapter;
  job: JobRow;
  answers: readonly ApplicationAnswer[];
}

interface JobRow {
  id: string;
  ats: Ats;
  tenant: string;
  postingId: string;
  applyUrl: string;
  companyId: string | null;
  title: string;
  place: string | null;
}

interface Candidate {
  applicationId: string;
  job: JobRow;
  adapter: AtsAdapter;
}

/** Everything the executor reads and writes. */
export interface SubmitExecutorDependencies {
  database: EngineDatabase;
  clock: Clock;
  applications: ApplicationService;
  store: EngineStore;
  pacing: PacingService;
  /** The vault opens the answers the executor fills. */
  vault: Vault;
  /** The one adapter per family (`engine/src/ats/index.ts`). */
  adapters: (ats: Ats) => AtsAdapter | null;
  /** The apply browser; one page at a time. */
  browser: BrowserDriver;
  quota: QuotaClient;
  safety: SubmitSafety;
  /** The uploaded resume's bytes, or null when the user has none. */
  resume: () => StoredResumeFile | null;
  artifacts: ArtifactWriter;
  dossiers: DossierWriter;
  /** The masked screenshot; defaults to the Playwright capture. */
  screenshot?: (page: Page) => Promise<Uint8Array | null>;
  /** The submit click; defaults to the one real click. */
  submitClick?: (page: Page, formSelector: string) => Promise<boolean>;
  live?: LiveViewHub | undefined;
  health?: { recordCaptcha: (ats: Ats) => void };
  logger?: Pick<Logger, "info" | "warn" | "error">;
}

/** The executor the engine and the tests call. */
export interface SubmitExecutor {
  /** Runs at most one application; never throws into the scheduler. */
  runNext: () => Promise<SubmitRunResult>;
  /** Applies the §6 crash recovery and releases a claim that never reached a click. */
  recover: () => Promise<void>;
  /** The application whose page is currently open, or null. */
  activeApplicationId: () => string | null;
}

const APPLICATION_STATE_SET: ReadonlySet<string> = new Set(APPLICATION_STATES);

function isAtsState(value: string): value is ApplicationState {
  return APPLICATION_STATE_SET.has(value);
}

/**
 * The applications a live executor in this process is already working, one set per database (§4.1: one instance
 * at a time; a second executor built over the same database must leave a card alone rather than fill it twice).
 * The shell's single-instance plugin prevents a second process; this closes the in-process seam.
 */
const ACTIVE_APPLICATIONS = new WeakMap<object, Set<string>>();

function activeApplications(database: EngineDatabase): Set<string> {
  const existing = ACTIVE_APPLICATIONS.get(database);

  if (existing !== undefined) {
    return existing;
  }

  const created = new Set<string>();

  ACTIVE_APPLICATIONS.set(database, created);

  return created;
}

/**
 * A required answer the card could not fill. `required` is not part of the approved hash (§6), so the hash check
 * alone cannot see it; the executor refuses before opening the form.
 * @param answers The answers stored for the application.
 * @returns The first blank required answer, or null.
 */
function blankRequiredAnswer(
  answers: readonly ApplicationAnswer[],
): ApplicationAnswer | null {
  return (
    answers.find(
      (answer) => answer.required === true && answer.value.trim() === "",
    ) ?? null
  );
}

function adapterFieldType(
  answer: ApplicationAnswer,
): AdapterPlan["fields"][number]["fieldType"] {
  const type = answer.fieldType;

  if (
    type === "text" ||
    type === "textarea" ||
    type === "select" ||
    type === "multiselect" ||
    type === "radio" ||
    type === "checkbox" ||
    type === "file" ||
    type === "date" ||
    type === "number" ||
    type === "email" ||
    type === "phone" ||
    type === "url"
  ) {
    return type;
  }

  return "text";
}

function planFields(answers: readonly ApplicationAnswer[]): AdapterField[] {
  return answers.map((answer) => ({
    answer: answer.value.trim() === "" ? null : answer.value,
    fieldName: answer.fieldId,
    fieldType: adapterFieldType(answer),
    label: answer.label,
    options: [],
    required: answer.required ?? false,
  }));
}

/**
 * The pacing key for a job: the company row when there is one, otherwise the board identity.
 * @param job The job being submitted.
 * @returns The key the company pacing rules count.
 */
function companyKey(job: JobRow): string {
  return job.companyId ?? `${job.ats}:${job.tenant}`;
}

/**
 * Waits for the board's confirmation signal.
 * @param adapter The family's adapter.
 * @param page The page after the click.
 * @param jobUrl The posting URL the form belongs to.
 * @returns True when the board confirmed the application.
 */
async function waitForConfirmation(
  adapter: AtsAdapter,
  page: Page,
  jobUrl: string,
): Promise<boolean> {
  // The adapter owns the board's confirmation wait (its own bounded `waitForFunction`). Calling it once keeps
  // the executor inside one time budget instead of multiplying the adapter's timeout by a poll loop.
  try {
    return await adapter.confirmation(page, jobUrl);
  } catch {
    return false;
  }
}

/**
 * The answers a dossier lists, exactly as they were approved.
 * @param answers The stored answers.
 * @returns One dossier field per answer.
 */
function dossierFields(answers: readonly ApplicationAnswer[]): DossierField[] {
  return answers.map((answer) => ({
    fieldId: answer.fieldId,
    flagged: answer.flagged,
    label: answer.label,
    required: answer.required ?? false,
    source: answer.source,
    value: answer.value,
  }));
}

/**
 * Builds the submit executor.
 * @param dependencies The database, browser, adapters, quota client, guard and record writers.
 * @returns The executor.
 */
export function createSubmitExecutor(
  dependencies: SubmitExecutorDependencies,
): SubmitExecutor {
  const log = dependencies.logger;
  const screenshot = dependencies.screenshot ?? captureMaskedScreenshot;
  const submitClick = dependencies.submitClick ?? clickSubmit;
  const owned = activeApplications(dependencies.database);
  let session: LiveSession | null = null;
  let running = false;

  const now = (): string => dependencies.clock.now().toISOString();

  function recordEvent(
    applicationId: string,
    kind: string,
    data: Record<string, string | number | boolean | null>,
    at = now(),
  ): void {
    dependencies.database.db
      .insert(events)
      .values({
        applicationId,
        at,
        data: JSON.stringify({ at, ...data }),
        kind,
      })
      .run();
  }

  function loadJob(jobId: string): JobRow | null {
    const row = dependencies.database.db
      .select()
      .from(jobs)
      .where(eq(jobs.id, jobId))
      .get();

    if (row === undefined || !isAts(row.ats)) {
      return null;
    }

    return {
      applyUrl: row.applyUrl,
      ats: row.ats,
      companyId: row.companyId,
      id: row.id,
      place: row.place,
      postingId: row.postingId,
      tenant: row.tenant,
      title: row.title,
    };
  }

  function buildPlan(job: JobRow, answers: readonly ApplicationAnswer[]) {
    const file = dependencies.resume();
    const fields: AdapterField[] = planFields(answers);

    // A required upload the person already has (the resume) is not stored as an answer row, so the plan names
    // the resume-labelled file control itself. Every family's filler matches that label the same way.
    if (
      file !== null &&
      !answers.some((answer) => answer.fieldType === "file") &&
      fields.every((field) => field.fieldType !== "file")
    ) {
      fields.push({
        answer: null,
        fieldName: null,
        fieldType: "file",
        label: "Resume/CV",
        options: [],
        required: true,
      });
    }

    return {
      answers,
      plan: {
        fields,
        resume:
          file === null
            ? null
            : {
                bytes: new Uint8Array(file.bytes),
                fieldName: null,
                filename: file.filename,
              },
        url: job.applyUrl,
      } satisfies AdapterPlan,
    };
  }

  function pacingNow(job: JobRow) {
    const settings = dependencies.store.getSettings();

    return dependencies.pacing.evaluate({
      at: dependencies.clock.now(),
      ats: job.ats,
      companyKey: companyKey(job),
      dailyLimit: settings.dailyLimitEnabled ? settings.dailyLimit : null,
      timeZone: settings.timeZone,
    });
  }

  function currentState(applicationId: string): ApplicationState | null {
    const row = dependencies.database.db
      .select({ state: applications.state })
      .from(applications)
      .where(eq(applications.id, applicationId))
      .get();

    return row === undefined || !isAtsState(row.state) ? null : row.state;
  }

  function needsYouReasonOf(applicationId: string): string | null {
    const row = dependencies.database.db
      .select({ reason: applications.needsYouReason })
      .from(applications)
      .where(eq(applications.id, applicationId))
      .get();

    return row?.reason ?? null;
  }

  /** Moves every approved card to the queue; pacing is checked when one is actually taken. */
  function queueApproved(): void {
    for (const application of dependencies.applications.list("approved")) {
      try {
        dependencies.applications.transition(application.id, {
          summary: "approved, waiting for a send slot",
          to: "queued",
        });
      } catch (error) {
        log?.warn("submit.queue_failed", {
          applicationId: application.id,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  function nextCandidate(): Candidate | null {
    const rows = dependencies.database.db
      .select()
      .from(applications)
      .where(eq(applications.state, "queued"))
      .all()
      .toSorted((left, right) =>
        left.stateChangedAt.localeCompare(right.stateChangedAt),
      );

    for (const row of rows) {
      const job = loadJob(row.jobId);

      if (job === null) {
        continue;
      }

      const adapter = dependencies.adapters(job.ats);

      if (adapter === null) {
        continue;
      }

      if (!pacingNow(job).allowed) {
        continue;
      }

      return { adapter, applicationId: row.id, job };
    }

    return null;
  }

  /**
   * An application left in `filling` or `verifying` with no live page, such as after the user resolved a
   * needs-you card or a crash recovery could not queue it. The next wake fills it again from the start.
   * @returns The first orphan, or null.
   */
  function nextOrphan(): Candidate | null {
    const rows = dependencies.database.db
      .select()
      .from(applications)
      .where(inArray(applications.state, ["filling", "verifying"]))
      .all();

    for (const row of rows) {
      const job = loadJob(row.jobId);

      if (job === null) {
        continue;
      }

      const adapter = dependencies.adapters(job.ats);

      if (adapter !== null && pacingNow(job).allowed) {
        return { adapter, applicationId: row.id, job };
      }
    }

    return null;
  }

  async function closeSession(
    reason: "done" | "error" | "closed",
  ): Promise<void> {
    const current = session;

    session = null;

    if (current === null) {
      return;
    }

    owned.delete(current.applicationId);
    await dependencies.live?.end(reason).catch(() => undefined);
    await dependencies.browser.close().catch(() => undefined);
  }

  function enterNeedsYou(
    candidate: { applicationId: string },
    reason:
      | "captcha"
      | "login_failed"
      | "code_not_found"
      | "account_exists"
      | "new_question"
      | "diff_mismatch"
      | "adapter_error"
      | "quota_unavailable"
      | "missing_answer",
    summary: string,
  ): SubmitRunResult {
    try {
      dependencies.applications.transition(candidate.applicationId, {
        context: { needsYouReason: reason },
        summary,
        to: "needs_you",
      });
    } catch (error) {
      log?.error("submit.needs_you_failed", {
        applicationId: candidate.applicationId,
        message: error instanceof Error ? error.message : String(error),
      });
    }

    return "needs_you";
  }

  async function detectCaptcha(
    page: Page,
    adapter: AtsAdapter,
    job: JobRow,
  ): Promise<{ present: boolean; provider: string | null }> {
    try {
      return await adapter.captcha(page);
    } catch (error) {
      log?.warn("submit.captcha_check_failed", {
        ats: job.ats,
        message: error instanceof Error ? error.message : String(error),
      });

      return { present: false, provider: null };
    }
  }

  /**
   * Reports a gate only the person can pass on the live page, without failing the wake.
   *
   * @param live The open page and the adapter that owns the family's gate copy.
   * @returns The gate, or null when the page shows no person-only step.
   */
  async function personGateOf(
    live: LiveSession,
  ): Promise<AdapterPersonGate | null> {
    if (live.adapter.personGate === undefined) {
      return null;
    }

    try {
      return await live.adapter.personGate(live.page);
    } catch (error) {
      log?.warn("submit.person_gate_check_failed", {
        ats: live.job.ats,
        message: error instanceof Error ? error.message : String(error),
      });

      return null;
    }
  }

  function artifactScreenshot(
    applicationId: string,
    kind: "screenshot" | "confirmation",
    bytes: Uint8Array | null,
    at: string,
  ): { kind: string; artifact: SavedArtifact; at: string } | null {
    if (bytes === null) {
      return null;
    }

    return {
      artifact: dependencies.artifacts.save({ applicationId, bytes, kind }),
      at,
      kind: kind === "screenshot" ? "before submit" : "confirmation",
    };
  }

  function writeDossier(
    candidate: Candidate,
    answers: readonly ApplicationAnswer[],
    screenshots: readonly {
      kind: string;
      artifact: SavedArtifact;
      at: string;
    }[],
    confirmation: "confirmed" | "unknown",
    remainingToday: number | null,
    at: string,
  ): void {
    const resume = dependencies.resume();

    const company =
      candidate.job.companyId === null
        ? candidate.job.tenant
        : (dependencies.database.db
            .select()
            .from(companies)
            .where(eq(companies.id, candidate.job.companyId))
            .get()?.name ?? candidate.job.tenant);

    dependencies.dossiers.write({
      applicationId: candidate.applicationId,
      approvedHash: approvedHashOf(candidate.applicationId),
      at,
      confirmation,
      fields: dossierFields(answers),
      files:
        resume === null
          ? []
          : [{ bytes: resume.bytes.byteLength, filename: resume.filename }],
      job: {
        ats: candidate.job.ats,
        company,
        postingId: candidate.job.postingId,
        tenant: candidate.job.tenant,
        title: candidate.job.title,
        url: candidate.job.applyUrl,
      },
      quotaRemainingToday: remainingToday,
      screenshots,
    });

    recordEvent(candidate.applicationId, "dossier", {
      screenshots: screenshots.length,
    });
  }

  /**
   * The steps after a clean fill: re-read, diff, claim, click, confirm, record.
   * @param live The open page and the approved plan.
   * @returns What this wake did.
   */
  async function finishAfterFill(live: LiveSession): Promise<SubmitRunResult> {
    let verification: AdapterVerification;

    try {
      verification = await live.adapter.verify(live.page, live.plan);
    } catch (error) {
      log?.warn("submit.verify_failed", {
        applicationId: live.applicationId,
        message: error instanceof Error ? error.message : String(error),
      });

      await closeSession("error");

      return enterNeedsYou(
        live,
        "adapter_error",
        "the form could not be re-read before submit",
      );
    }

    if (verification.captcha.present) {
      dependencies.health?.recordCaptcha(live.job.ats);
      live.phase = "post_fill";
      session = live;

      return enterNeedsYou(
        live,
        "captcha",
        "a captcha is waiting in Live view",
      );
    }

    const diff = preSubmitDiff({
      answers: live.answers,
      approvedHash: approvedHashOf(live.applicationId),
      job: live.job,
      liveUrl: live.page.url(),
      verification,
    });

    if (!diff.empty) {
      log?.warn("submit.diff_mismatch", {
        applicationId: live.applicationId,
        problems: describeDiff(diff),
      });

      await closeSession("error");

      return enterNeedsYou(
        live,
        "diff_mismatch",
        `the live form changed: ${describeDiff(diff)}`,
      );
    }

    // §2 rule 8 again, on the *final* page: a fixture URL that redirected to a real ATS must still be refused.
    const liveRefusal = dependencies.safety.refusal(live.page.url());

    if (liveRefusal !== null) {
      log?.error("submit.host_refused", {
        applicationId: live.applicationId,
        reason: liveRefusal,
      });
      await closeSession("error");

      return enterNeedsYou(live, "adapter_error", refusalSummary(liveRefusal));
    }

    if (dependencies.live?.takenOver() === true) {
      session = live;

      return "none";
    }

    if (!pacingNow(live.job).allowed) {
      await closeSession("error");

      return enterNeedsYou(
        live,
        "adapter_error",
        "pacing refused the send after the form was filled",
      );
    }

    let claim: Awaited<ReturnType<QuotaClient["claim"]>>;

    try {
      claim = await dependencies.quota.claim(live.applicationId);
    } catch {
      claim = { kind: "unreachable" };
    }

    if (claim.kind !== "granted") {
      log?.warn("submit.quota_refused", {
        applicationId: live.applicationId,
        outcome: quotaOutcomeLabel(claim),
      });

      await closeSession("error");

      return enterNeedsYou(
        live,
        "quota_unavailable",
        `no send slot right now (${quotaOutcomeLabel(claim)})`,
      );
    }

    recordEvent(live.applicationId, "quota.claim", {
      remainingToday: claim.remainingToday,
    });

    try {
      dependencies.applications.transition(live.applicationId, {
        context: {
          submitGuards: {
            diffEmpty: true,
            pacingAllowed: true,
            quotaClaimed: true,
          },
        },
        summary: "clicking submit",
        to: "submitting",
      });
    } catch (error) {
      await dependencies.quota.release(live.applicationId);
      await closeSession("error");

      return enterNeedsYou(
        live,
        "adapter_error",
        error instanceof Error ? error.message : "the submit was refused",
      );
    }

    const beforeAt = now();
    const beforeBytes = await screenshot(live.page).catch(() => null);

    const before = artifactScreenshot(
      live.applicationId,
      "screenshot",
      beforeBytes,
      beforeAt,
    );

    // §6: the click intent is durable before the click. A crash after this row and before the click is still
    // maybe_submitted, because SQLite cannot prove the network round trip did not start.
    recordEvent(live.applicationId, "submit.clicking", {});

    let clicked: boolean;

    try {
      clicked = await submitClick(live.page, live.adapter.formSelector);
    } catch (error) {
      log?.warn("submit.click_failed", {
        applicationId: live.applicationId,
        message: error instanceof Error ? error.message : String(error),
      });
      clicked = false;
    }

    if (!clicked) {
      log?.warn("submit.click_missing", {
        applicationId: live.applicationId,
        ats: live.job.ats,
      });

      await dependencies.quota.release(live.applicationId);

      try {
        dependencies.applications.transition(live.applicationId, {
          summary: "the submit control was not clicked; never retried",
          to: "maybe_submitted",
        });
      } catch (error) {
        log?.error("submit.maybe_failed", {
          applicationId: live.applicationId,
          message: error instanceof Error ? error.message : String(error),
        });
      }

      writeDossier(
        live,
        live.answers,
        before === null ? [] : [before],
        "unknown",
        claim.remainingToday,
        now(),
      );
      await closeSession("error");

      return "submitted";
    }

    const confirmed = await waitForConfirmation(
      live.adapter,
      live.page,
      live.job.applyUrl,
    );

    const screenshots = before === null ? [] : [before];

    // §10.1: a click that reached the board counts as a submit for pacing even if the confirmation is unclear.
    dependencies.pacing.recordSubmit({
      applicationId: live.applicationId,
      at: dependencies.clock.now(),
      ats: live.job.ats,
      companyKey: companyKey(live.job),
    });

    if (confirmed) {
      const afterBytes = await screenshot(live.page).catch(() => null);

      const after = artifactScreenshot(
        live.applicationId,
        "confirmation",
        afterBytes,
        now(),
      );

      if (after !== null) {
        screenshots.push(after);
      }

      dependencies.applications.transition(live.applicationId, {
        summary: "the board confirmed the application",
        to: "submitted",
      });
      dependencies.applications.transition(live.applicationId, {
        summary: "confirmation seen",
        to: "confirmed",
      });

      writeDossier(
        live,
        live.answers,
        screenshots,
        "confirmed",
        claim.remainingToday,
        now(),
      );
      await closeSession("done");

      log?.info("submit.confirmed", {
        applicationId: live.applicationId,
        ats: live.job.ats,
      });

      return "submitted";
    }

    dependencies.applications.transition(live.applicationId, {
      summary: "the board did not confirm; never retried",
      to: "maybe_submitted",
    });

    writeDossier(
      live,
      live.answers,
      screenshots,
      "unknown",
      claim.remainingToday,
      now(),
    );
    await closeSession("error");

    log?.warn("submit.maybe_submitted", {
      applicationId: live.applicationId,
      ats: live.job.ats,
    });

    return "submitted";
  }

  function approvedHashOf(applicationId: string): string | null {
    return (
      dependencies.database.db
        .select({ hash: applications.approvedHash })
        .from(applications)
        .where(eq(applications.id, applicationId))
        .get()?.hash ?? null
    );
  }

  async function fillAndFinish(live: LiveSession): Promise<SubmitRunResult> {
    const captcha = await detectCaptcha(live.page, live.adapter, live.job);

    if (captcha.present) {
      dependencies.health?.recordCaptcha(live.job.ats);
      live.phase = "pre_fill";
      session = live;

      return enterNeedsYou(
        live,
        "captcha",
        "a captcha is waiting in Live view",
      );
    }

    // An employer can put email authentication, a one-time code or an identity check in front of the form. The
    // engine never does that itself, so the card waits for the person and the open page stays in Live view.
    const gate = await personGateOf(live);

    if (gate !== null) {
      live.phase = "pre_fill";
      session = live;

      return enterNeedsYou(live, gate.reason, gate.detail);
    }

    if (dependencies.live?.takenOver() === true) {
      session = live;

      return "none";
    }

    let report: Awaited<ReturnType<AtsAdapter["fill"]>>;

    try {
      report = await live.adapter.fill(live.page, live.plan);
    } catch (error) {
      log?.warn("submit.fill_failed", {
        applicationId: live.applicationId,
        message: error instanceof Error ? error.message : String(error),
      });

      await closeSession("error");

      return enterNeedsYou(
        live,
        "adapter_error",
        "the application form could not be filled",
      );
    }

    if (report.gate !== undefined && report.gate !== null) {
      live.phase = "pre_fill";
      session = live;

      return enterNeedsYou(live, report.gate.reason, report.gate.detail);
    }

    if (!report.formFound) {
      await closeSession("error");

      return enterNeedsYou(
        live,
        "adapter_error",
        "the application form was not found",
      );
    }

    if (report.failures.length > 0) {
      log?.warn("submit.fill_incomplete", {
        applicationId: live.applicationId,
        failures: report.failures.length,
      });

      await closeSession("error");

      return enterNeedsYou(
        live,
        "missing_answer",
        `the form still needs ${String(report.failures.length)} field(s)`,
      );
    }

    try {
      if (currentState(live.applicationId) === "filling") {
        dependencies.applications.transition(live.applicationId, {
          summary: `filled ${String(report.filled)} field(s), re-reading the form`,
          to: "verifying",
        });
      }
    } catch (error) {
      await closeSession("error");

      return enterNeedsYou(
        live,
        "adapter_error",
        error instanceof Error
          ? error.message
          : "the form could not be verified",
      );
    }

    live.phase = "post_fill";
    session = live;

    return await finishAfterFill(live);
  }

  async function startCandidate(
    candidate: Candidate,
    resuming = false,
  ): Promise<SubmitRunResult> {
    // A second executor over the same database must leave a card the first one is already filling alone.
    if (owned.has(candidate.applicationId)) {
      return "none";
    }

    owned.add(candidate.applicationId);

    try {
      const answers = readAnswers(dependencies, candidate.applicationId);
      const built = buildPlan(candidate.job, answers);
      const driver = dependencies.browser;

      if (!resuming) {
        try {
          dependencies.applications.transition(candidate.applicationId, {
            summary: "opening the application form",
            to: "filling",
          });
        } catch (error) {
          log?.warn("submit.start_failed", {
            applicationId: candidate.applicationId,
            message: error instanceof Error ? error.message : String(error),
          });

          return "none";
        }
      }

      // §2 rule 8: the guard runs before the browser is opened and before any click. A development build can only
      // ever reach a fixture host, so the application is parked with a clear reason instead of being sent.
      const refusal = dependencies.safety.refusal(candidate.job.applyUrl);

      if (refusal !== null) {
        log?.error("submit.host_refused", {
          applicationId: candidate.applicationId,
          reason: refusal,
        });

        return enterNeedsYou(
          candidate,
          "adapter_error",
          refusalSummary(refusal),
        );
      }

      // §9: a required answer the card could not fill (and the hash does not cover) never reaches the form.
      const blank = blankRequiredAnswer(answers);

      if (blank !== null) {
        log?.warn("submit.missing_answer", {
          applicationId: candidate.applicationId,
          fieldId: blank.fieldId,
        });

        return enterNeedsYou(
          candidate,
          "missing_answer",
          "a required answer is still empty",
        );
      }

      let page: Page;

      try {
        page = await driver.open(candidate.job.applyUrl);
      } catch (error) {
        log?.warn("submit.browser_failed", {
          applicationId: candidate.applicationId,
          message: error instanceof Error ? error.message : String(error),
        });
        await dependencies.browser.close().catch(() => undefined);

        return enterNeedsYou(
          candidate,
          "adapter_error",
          "the apply browser could not open the form",
        );
      }

      const live: LiveSession = {
        adapter: candidate.adapter,
        answers: built.answers,
        applicationId: candidate.applicationId,
        driver,
        job: candidate.job,
        page,
        phase: "pre_fill",
        plan: built.plan,
      };

      session = live;

      if (dependencies.live !== undefined) {
        await dependencies.live
          .begin(candidate.applicationId, driver)
          .catch(() => undefined);
      }

      return await fillAndFinish(live);
    } finally {
      // A session parked for a captcha or a take-over keeps its card; every other exit returns it to the pool.
      if (session?.applicationId !== candidate.applicationId) {
        owned.delete(candidate.applicationId);
      }
    }
  }

  async function resumeSession(live: LiveSession): Promise<SubmitRunResult> {
    const state = currentState(live.applicationId);

    if (state === "needs_you") {
      const reason = needsYouReasonOf(live.applicationId);

      if (reason !== "captcha" && reason !== "login_failed") {
        await closeSession("closed");

        return "none";
      }

      if (dependencies.live?.takenOver() === true) {
        return "none";
      }

      if (reason === "captcha") {
        const captcha = await detectCaptcha(live.page, live.adapter, live.job);

        if (captcha.present) {
          return "none";
        }
      } else {
        // The person signed in or completed the identity step in Live view. If the gate is still showing, they
        // hand back too early; never fill the identity page.
        const gate = await personGateOf(live);

        if (gate !== null) {
          return "none";
        }
      }

      try {
        dependencies.applications.resolveNeedsYou(
          live.applicationId,
          "resumed",
        );
      } catch (error) {
        log?.warn("submit.resume_failed", {
          applicationId: live.applicationId,
          message: error instanceof Error ? error.message : String(error),
        });
        await closeSession("error");

        return "none";
      }
    }

    if (state !== "needs_you" && state !== "filling" && state !== "verifying") {
      await closeSession("closed");

      return "none";
    }

    if (dependencies.live?.takenOver() === true) {
      return "none";
    }

    if (live.phase === "pre_fill") {
      return await fillAndFinish(live);
    }

    if (currentState(live.applicationId) === "filling") {
      try {
        dependencies.applications.transition(live.applicationId, {
          summary: "resuming after Live view",
          to: "verifying",
        });
      } catch {
        // The state already moved; the diff below still decides.
      }
    }

    return await finishAfterFill(live);
  }

  /**
   * Re-checks one `maybe_submitted` application with the board's confirmation signal. This never retries the
   * submit: a true answer confirms it, anything else leaves it for the user.
   * @returns True when a pending application was opened for a check.
   */
  async function confirmPending(): Promise<boolean> {
    const pending = dependencies.database.db
      .select()
      .from(applications)
      .where(eq(applications.state, "maybe_submitted"))
      .all()
      .toSorted((left, right) =>
        right.stateChangedAt.localeCompare(left.stateChangedAt),
      );

    const found = pending.flatMap((row) => {
      const job = loadJob(row.jobId);
      const adapter = job === null ? null : dependencies.adapters(job.ats);

      return job === null || adapter === null ? [] : [{ adapter, job, row }];
    });

    const [next] = found;

    if (next === undefined) {
      return false;
    }

    // §2 rule 8 applies to every page this build opens, including a confirmation re-check: a development build
    // never touches a real ATS host. The card stays maybe_submitted for the user to settle.
    const refusal = dependencies.safety.refusal(next.job.applyUrl);

    if (refusal !== null) {
      log?.warn("submit.confirm_refused", {
        applicationId: next.row.id,
        reason: refusal,
      });

      return true;
    }

    let page: Page;

    try {
      page = await dependencies.browser.open(next.job.applyUrl);
    } catch {
      return true;
    }

    try {
      if (await next.adapter.confirmation(page, next.job.applyUrl)) {
        dependencies.applications.transition(next.row.id, {
          summary: "a later confirmation check found the application",
          to: "confirmed",
        });

        log?.info("submit.late_confirmation", { applicationId: next.row.id });
      }
    } catch {
      // Unreadable stays maybe_submitted.
    } finally {
      await dependencies.browser.close().catch(() => undefined);
    }

    return true;
  }

  async function runNext(): Promise<SubmitRunResult> {
    // One wake at a time: a timer tick and a manual wake must never both drive the same page.
    if (running) {
      return "none";
    }

    running = true;

    try {
      queueApproved();

      if (session !== null) {
        return await resumeSession(session);
      }

      const candidate = nextCandidate();

      if (candidate !== null) {
        return await startCandidate(candidate);
      }

      const orphan = nextOrphan();

      if (orphan !== null) {
        return await startCandidate(orphan, true);
      }

      if (await confirmPending()) {
        return "none";
      }

      return "none";
    } catch (error) {
      log?.error("submit.run_failed", {
        message: error instanceof Error ? error.message : String(error),
      });
      await closeSession("error");

      return "none";
    } finally {
      running = false;
    }
  }

  return {
    runNext,
    activeApplicationId: () => session?.applicationId ?? null,
    recover: async () => {
      const interrupted = dependencies.database.db
        .select()
        .from(applications)
        .where(
          inArray(applications.state, ["filling", "verifying", "submitting"]),
        )
        .all();

      const ids = interrupted.map((row) => row.id);

      const claimRows =
        ids.length === 0
          ? []
          : dependencies.database.db
              .select({ applicationId: events.applicationId })
              .from(events)
              .where(
                and(
                  inArray(events.applicationId, ids),
                  eq(events.kind, "quota.claim"),
                ),
              )
              .all();

      const clickRows =
        ids.length === 0
          ? []
          : dependencies.database.db
              .select({ applicationId: events.applicationId })
              .from(events)
              .where(
                and(
                  inArray(events.applicationId, ids),
                  eq(events.kind, "submit.clicking"),
                ),
              )
              .all();

      const claimed = new Set(claimRows.map((row) => row.applicationId));
      const clicked = new Set(clickRows.map((row) => row.applicationId));

      // §11.2: a claim whose submit was never clicked goes back before anything else happens.
      await Promise.all(
        ids
          .filter((id) => claimed.has(id) && !clicked.has(id))
          .map(async (id) => {
            await dependencies.quota.release(id);
            recordEvent(id, "quota.released", { reason: "engine restart" });
          }),
      );

      session = null;

      // A captcha page cannot survive a restart. Returning it to its prior state lets the §6 recovery below requeue
      // it with a fresh attempt instead of leaving a needs-you card whose Live view has no page.
      const waiting = dependencies.database.db
        .select()
        .from(applications)
        .where(
          and(
            eq(applications.state, "needs_you"),
            eq(applications.needsYouReason, "captcha"),
          ),
        )
        .all();

      for (const row of waiting) {
        try {
          dependencies.applications.resolveNeedsYou(row.id, "resumed");
        } catch {
          // A needs-you row without a resumable prior state stays for the user.
        }
      }

      dependencies.applications.recoverInterrupted();

      // The executor enters `submitted` only after the board's confirmation was seen, so a restart between
      // `submitted` and `confirmed` can finish that last step without a network check.
      const unconfirmed = dependencies.database.db
        .select()
        .from(applications)
        .where(eq(applications.state, "submitted"))
        .all();

      for (const row of unconfirmed) {
        try {
          dependencies.applications.transition(row.id, {
            summary: "the confirmation was seen before the restart",
            to: "confirmed",
          });
        } catch (error) {
          log?.warn("submit.recover_confirm_failed", {
            applicationId: row.id,
            message: error instanceof Error ? error.message : String(error),
          });
        }
      }
    },
  };
}

/** The attempt cap the state machine uses, re-exported so a test names one number. */
export { MAX_ATTEMPTS as SUBMIT_MAX_ATTEMPTS } from "@overture/shared/state-machine";

/** The recovery rule, re-exported for the crash-recovery test beside the executor. */
export { recoverOnStartup } from "@overture/shared/state-machine";
