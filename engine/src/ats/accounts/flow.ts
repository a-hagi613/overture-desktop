/**
 * The `createTenantAccount` orchestration for Workday and SuccessFactors
 * (`docs/design/workday-sf-accounts.md` §4 option 2, steps 1–5).
 *
 * The gate is the only way in: a creation needs a stored consent for exactly this job and tenant, and one consent
 * authorises one attempt. The generated password is sealed in `ats_accounts` before any page opens, the atomic
 * insert is the claim, and every branch that needs a person leaves the application `discovered` with no card.
 *
 * The browser is a seam (`TenantAccountBrowser`) so every rule below is tested against a scripted page, and the
 * real Playwright adapter lives in `browser.ts`.
 *
 * Behaviour re-implemented from the MIT sources in `docs/design/workday-sf-accounts.md` §9 (qbeka/jev-job-search,
 * HarshadLambate/workday-autofill, felledsequoia/job-application-skill, feder-cr/Jobs_Applier_AI_Agent,
 * AbhishekMandapmalvi/AutoApply, leopu00/job-hunter-team); attribution is in `THIRD_PARTY_NOTICES`.
 */

import { randomBytes } from "node:crypto";

import { eq } from "drizzle-orm";

import type { Ats } from "@overture/shared/ats";
import { isAts } from "@overture/shared/ats";
import { applications, jobs } from "@overture/shared/db/desktop-schema";

import type { Clock } from "../../core/clock.ts";
import type { EngineDatabase } from "../../db/open.ts";
import type { Logger } from "../../obs/logger.ts";
import type { FormRead } from "../../prep/form.ts";
import { isAllowedVerificationLink } from "../../mail/codes.ts";
import type { VerificationCode } from "../../mail/codes.ts";
import { requireAccountConsent } from "./consent.ts";
import { checkAccountLimits } from "./limits.ts";
import { generateAccountPassword } from "./password.ts";
import { writeAccountClaim, writeAccountResult } from "./records.ts";
import type { AccountConsent, AccountResultOutcome } from "./records.ts";
import { isAccountFamily } from "./store.ts";
import type { AccountFamily, AtsAccountStore } from "./store.ts";

/** How long the flow waits for the tenant's verification mail (`§6`). */
export const ACCOUNT_VERIFICATION_WAIT_MS = 600_000;

/** How long Live view waits for a person at a challenge (`§7`). */
export const ACCOUNT_LIVE_VIEW_WAIT_MS = 600_000;

/** The outcomes the account step can report after the create click (`§5`, §1 missing vocabulary). */
export const ACCOUNT_PAGE_OUTCOMES = [
  "created",
  "account_exists",
  "login_failed",
  "password_refused",
  "locked",
  "verify_email",
  "unknown",
] as const;

export type AccountPageOutcome = (typeof ACCOUNT_PAGE_OUTCOMES)[number];

/** What the tenant's page shows when the flow first opens it. */
export type AccountStep =
  | { kind: "account_form" }
  | { kind: "sign_in" }
  | { kind: "verify_email" }
  | { kind: "challenge"; provider: string | null }
  | { kind: "locked" }
  | { kind: "closed" }
  | { kind: "unexpected"; detail: string };

/**
 * One opened tenant page. The orchestration drives every decision; the adapter only reads and writes the DOM.
 */
export interface TenantAccountPage {
  /** What step the tenant shows now. */
  step: () => Promise<AccountStep>;
  /** A real challenge frame (`recaptcha`/`hcaptcha`/`turnstile`), never `noCaptchaWrapper`. */
  challenge: () => Promise<{ present: boolean; provider: string | null }>;
  /** Fills the create-account form with the user's email and the generated password. */
  fillAccount: (input: { email: string; password: string }) => Promise<boolean>;
  /** Ticks the candidate-account terms box, only because the consent said so. */
  acceptTerms: () => Promise<boolean>;
  /** Trusted click on the tenant's own Create Account button. */
  clickCreate: () => Promise<void>;
  /** Reads what the tenant said after the click. */
  readOutcome: () => Promise<AccountPageOutcome>;
  /** Reads the application form the tenant serves after the account exists. */
  readForm: () => Promise<FormRead>;
  /** Types a verification code into the tenant's code control. */
  enterCode: (code: string) => Promise<boolean>;
  /** Opens a verification link in the same browser context. */
  followLink: (link: string) => Promise<void>;
  /** One sign-in attempt with the stored account; never creates. */
  signIn: (input: {
    email: string;
    password: string;
  }) => Promise<AccountPageOutcome>;
  /** Releases the page. */
  close: () => Promise<void>;
}

/** The one seam the flow uses to reach the tenant page. */
export interface TenantAccountBrowser {
  open: (input: {
    ats: AccountFamily;
    tenant: string;
    applyUrl: string;
  }) => Promise<TenantAccountPage>;
}

/** What a run reports. A person branch leaves the application `discovered`. */
export type AccountRunResult =
  | { outcome: "created"; formRead: FormRead }
  | { outcome: "existing"; formRead: FormRead }
  | {
      outcome: "needs_person";
      reason: "captcha" | "code_not_found" | "login_failed" | "account_exists";
    }
  | {
      outcome: "failed";
      reason:
        | "posting_closed"
        | "terms_not_accepted"
        | "page_not_found"
        | "password_refused"
        | "locked"
        | "unknown"
        | "no_account";
    };

/** The route's typed refusals (`§4.3`); no email, tenant secret or page text. */
export type AccountFlowCode =
  | "account_not_discovered"
  | "account_exists"
  | "account_in_flight"
  | "terms_not_accepted"
  | "account_rate_limited"
  | "email_missing";

/** A refused request, carrying the HTTP status the route answers with. */
export class AccountFlowError extends Error {
  readonly code: AccountFlowCode;

  readonly status: number;

  readonly retryAfterMs: number | undefined;

  constructor(status: number, code: AccountFlowCode, retryAfterMs?: number) {
    super(code);
    this.name = "AccountFlowError";
    this.code = code;
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

/** One claimed attempt: everything the run needs, including the sealed password it typed. */
export interface AccountAttempt {
  applicationId: string;
  jobId: string;
  ats: AccountFamily;
  tenant: string;
  applyUrl: string;
  email: string;
  password: string;
  consent: AccountConsent;
}

/** Everything the flow needs. */
export interface TenantAccountFlowDependencies {
  database: EngineDatabase;
  store: AtsAccountStore;
  clock: Clock;
  browser: TenantAccountBrowser;
  /** Re-checks the posting is live before any page opens. */
  recheck: (jobId: string) => Promise<"alive" | "closed" | "unknown">;
  /** The verification mail that arrived since `since`, or null when none did. */
  mail: { wait: (since: Date) => Promise<VerificationCode | null> };
  /** The person: Live view for a challenge or an unexpected page, and the paste-a-code fallback. */
  person: {
    liveView: (input: {
      applicationId: string;
      reason: "captcha" | "code_not_found" | "unexpected";
      page: TenantAccountPage;
      waitMs: number;
    }) => Promise<boolean>;
    requestCode: (input: { applicationId: string }) => Promise<string | null>;
  };
  /** The user's account email, from Settings → Account. */
  email: () => string | null;
  /** A password source; the engine passes the OS CSPRNG. */
  generatePassword?: (() => string) | undefined;
  verificationWaitMs?: number | undefined;
  liveViewWaitMs?: number | undefined;
  logger?: Logger | undefined;
}

interface AttemptTarget {
  applicationId: string;
  jobId: string;
  ats: Ats;
  tenant: string;
}

function loadTarget(
  database: EngineDatabase,
  applicationId: string,
): AttemptTarget & { state: string; applyUrl: string } {
  const row = database.db
    .select({
      applicationId: applications.id,
      applyUrl: jobs.applyUrl,
      ats: jobs.ats,
      jobId: jobs.id,
      state: applications.state,
      tenant: jobs.tenant,
    })
    .from(applications)
    .innerJoin(jobs, eq(jobs.id, applications.jobId))
    .where(eq(applications.id, applicationId))
    .get();

  if (row === undefined || !isAts(row.ats)) {
    throw new AccountFlowError(404, "account_not_discovered");
  }

  return { ...row, ats: row.ats };
}

/**
 * Validates, gates and claims one creation, sealing the password before anything is typed.
 *
 * This is synchronous on purpose: the route can answer `409`/`429` deterministically, and the unique
 * `(ats, tenant)` insert is the atomic claim. The page work starts only in `runTenantAccount`.
 *
 * @param dependencies The database, store, clock and seams.
 * @param input The application and the stored consent the person's click produced.
 * @returns The claimed attempt, with its password sealed in `ats_accounts`.
 */
export function beginTenantAccount(
  dependencies: TenantAccountFlowDependencies,
  input: { applicationId: string; consent: AccountConsent },
): AccountAttempt {
  const target = loadTarget(dependencies.database, input.applicationId);

  if (target.state !== "discovered") {
    throw new AccountFlowError(409, "account_not_discovered");
  }

  if (!isAccountFamily(target.ats)) {
    throw new AccountFlowError(409, "account_not_discovered");
  }

  const { ats } = target;

  // The gate proves a stored consent exists for exactly this job and tenant. The provided object must be that
  // stored record, so a caller cannot make one up.
  const stored = requireAccountConsent(
    { database: dependencies.database },
    {
      applicationId: target.applicationId,
      ats,
      jobId: target.jobId,
      tenant: target.tenant,
    },
    input.consent.consentId,
  );

  if (dependencies.store.get(ats, target.tenant) !== null) {
    throw new AccountFlowError(409, "account_exists");
  }

  const limit = checkAccountLimits(dependencies, {
    ats,
    excludeConsentId: stored.consentId,
    tenant: target.tenant,
  });

  if (!limit.allowed) {
    throw new AccountFlowError(
      limit.code === "account_in_flight" ? 409 : 429,
      limit.code,
      limit.retryAfterMs,
    );
  }

  const email = dependencies.email();

  if (email === null || email.trim() === "") {
    throw new AccountFlowError(422, "email_missing");
  }

  const password = (
    dependencies.generatePassword ??
    (() => generateAccountPassword((count) => randomBytes(count)))
  )();

  const at = dependencies.clock.now().toISOString();

  dependencies.database.sqlite.transaction(() => {
    const claimed = dependencies.store.claim({
      ats,
      email,
      password,
      tenant: target.tenant,
    });

    if (claimed === null) {
      throw new AccountFlowError(409, "account_in_flight");
    }

    writeAccountClaim(dependencies.database, {
      applicationId: target.applicationId,
      at,
      ats,
      consentId: stored.consentId,
      jobId: target.jobId,
      tenant: target.tenant,
    });
  })();

  return {
    applicationId: target.applicationId,
    applyUrl: target.applyUrl,
    ats,
    consent: stored,
    email,
    jobId: target.jobId,
    password,
    tenant: target.tenant,
  };
}

/**
 * Runs one claimed attempt: re-check, open, fill, terms, trusted click, verification, read.
 *
 * Every failure that happens before the click removes the claim (the tenant cannot have created anything). A
 * post-click outcome that may have created the account keeps the row and stops for the person.
 *
 * @param dependencies The database, store, clock and seams.
 * @param attempt The claimed attempt from `beginTenantAccount`.
 * @returns The outcome; never throws for a person-only branch.
 */
export async function runTenantAccount(
  dependencies: TenantAccountFlowDependencies,
  attempt: AccountAttempt,
): Promise<AccountRunResult> {
  const state = { recorded: false };

  const finish = (
    outcome: AccountResultOutcome,
    removeRow: boolean,
  ): AccountRunResult => {
    state.recorded = true;

    if (removeRow) {
      dependencies.store.remove(attempt.ats, attempt.tenant);
    }

    writeAccountResult(dependencies.database, {
      applicationId: attempt.applicationId,
      at: dependencies.clock.now().toISOString(),
      ats: attempt.ats,
      consentId: attempt.consent.consentId,
      jobId: attempt.jobId,
      outcome,
      tenant: attempt.tenant,
    });

    dependencies.logger?.info("account.flow", {
      ats: attempt.ats,
      outcome,
      tenant: attempt.tenant,
    });

    return resultFor(outcome);
  };

  try {
    return await runAttempt(dependencies, attempt, finish);
  } catch {
    // A driver or page failure must still end the attempt, or a claim would block every later creation.
    return state.recorded
      ? { outcome: "failed", reason: "unknown" }
      : finish("unknown", false);
  }
}

/**
 * Runs one claimed attempt after the re-check, mapping every page branch to a result.
 *
 * @param dependencies The flow seams.
 * @param attempt The claimed attempt.
 * @param finish Records the result and applies the row policy.
 * @returns The run result.
 */
async function runAttempt(
  dependencies: TenantAccountFlowDependencies,
  attempt: AccountAttempt,
  finish: (
    outcome: AccountResultOutcome,
    removeRow: boolean,
  ) => AccountRunResult,
): Promise<AccountRunResult> {
  if ((await dependencies.recheck(attempt.jobId)) === "closed") {
    return finish("posting_closed", true);
  }

  let page: TenantAccountPage;

  try {
    page = await dependencies.browser.open({
      applyUrl: attempt.applyUrl,
      ats: attempt.ats,
      tenant: attempt.tenant,
    });
  } catch {
    return finish("page_not_found", true);
  }

  try {
    const step = await settleStep(dependencies, attempt, page);

    if (step.kind === "captcha") {
      return finish("captcha", true);
    }

    if (step.kind === "locked") {
      return finish("locked", false);
    }

    if (step.kind === "closed") {
      return finish("posting_closed", true);
    }

    if (step.kind === "account_exists") {
      return finish("account_exists", true);
    }

    if (step.kind === "unexpected") {
      return finish("unexpected", false);
    }

    if (step.kind === "verify_email") {
      return await verifyEmail(dependencies, attempt, page, finish);
    }

    if (
      !(await page.fillAccount({
        email: attempt.email,
        password: attempt.password,
      }))
    ) {
      return finish("page_not_found", true);
    }

    if (!(await page.acceptTerms())) {
      return finish("terms_not_accepted", true);
    }

    const since = dependencies.clock.now();

    await page.clickCreate();

    return await readAfterClick(dependencies, attempt, page, since, finish);
  } finally {
    await page.close().catch(() => undefined);
  }
}

type StepVerdict =
  | { kind: "go" }
  | { kind: "captcha" }
  | { kind: "locked" }
  | { kind: "closed" }
  | { kind: "account_exists" }
  | { kind: "verify_email" }
  | { kind: "unexpected" };

/**
 * Reads the tenant's step and, when it needs a person, hands it to Live view once.
 *
 * @param dependencies The seams.
 * @param attempt The attempt.
 * @param page The open page.
 * @returns The verdict the run acts on.
 */
async function settleStep(
  dependencies: TenantAccountFlowDependencies,
  attempt: AccountAttempt,
  page: TenantAccountPage,
): Promise<StepVerdict> {
  const step = await page.step();

  if (step.kind === "account_form") {
    const challenge = await page.challenge();

    if (!challenge.present) {
      return { kind: "go" };
    }

    return (await askPerson(dependencies, attempt, page, "captcha"))
      ? { kind: "go" }
      : { kind: "captcha" };
  }

  if (step.kind === "challenge") {
    return (await askPerson(dependencies, attempt, page, "captcha"))
      ? { kind: "go" }
      : { kind: "captcha" };
  }

  if (step.kind === "locked") {
    return { kind: "locked" };
  }

  if (step.kind === "closed") {
    return { kind: "closed" };
  }

  if (step.kind === "sign_in") {
    // A create intent that lands on sign-in means the tenant already knows the email.
    return { kind: "account_exists" };
  }

  if (step.kind === "verify_email") {
    return { kind: "verify_email" };
  }

  return (await askPerson(dependencies, attempt, page, "unexpected"))
    ? { kind: "go" }
    : { kind: "unexpected" };
}

async function askPerson(
  dependencies: TenantAccountFlowDependencies,
  attempt: AccountAttempt,
  page: TenantAccountPage,
  reason: "captcha" | "unexpected",
): Promise<boolean> {
  return await dependencies.person.liveView({
    applicationId: attempt.applicationId,
    page,
    reason,
    waitMs: dependencies.liveViewWaitMs ?? ACCOUNT_LIVE_VIEW_WAIT_MS,
  });
}

/**
 * Reads the page after the create click and maps it to the row policy and the run result.
 *
 * @param dependencies The flow seams.
 * @param attempt The claimed attempt.
 * @param page The open page.
 * @param since The instant the click was made, for the mail search.
 * @param finish Records the result and applies the row policy.
 * @returns The run result.
 */
async function readAfterClick(
  dependencies: TenantAccountFlowDependencies,
  attempt: AccountAttempt,
  page: TenantAccountPage,
  since: Date,
  finish: (
    outcome: AccountResultOutcome,
    removeRow: boolean,
  ) => AccountRunResult,
): Promise<AccountRunResult> {
  const outcome = await page.readOutcome();

  if (outcome === "created") {
    const formRead = await page.readForm();

    finish("created", false);

    return { outcome: "created", formRead };
  }

  if (outcome === "verify_email") {
    return await verifyEmail(dependencies, attempt, page, finish, since);
  }

  return finishFromOutcome(outcome, finish);
}

function finishFromOutcome(
  outcome: AccountPageOutcome,
  finish: (
    outcome: AccountResultOutcome,
    removeRow: boolean,
  ) => AccountRunResult,
): AccountRunResult {
  if (outcome === "account_exists") {
    return finish("account_exists", true);
  }

  if (outcome === "login_failed") {
    return finish("login_failed", false);
  }

  if (outcome === "password_refused") {
    return finish("password_refused", false);
  }

  if (outcome === "locked") {
    return finish("locked", false);
  }

  // `unknown` is kept (the account may exist) and treated as a person problem, never as an account that exists.
  return finish("unknown", false);
}

/**
 * Completes email verification through the user's IMAP, or falls back to asking for a pasted code.
 *
 * @param dependencies The flow seams.
 * @param attempt The claimed attempt.
 * @param page The open page.
 * @param finish Records the result and applies the row policy.
 * @param since The instant the account action reached the verification step.
 * @returns The run result.
 */
async function verifyEmail(
  dependencies: TenantAccountFlowDependencies,
  attempt: AccountAttempt,
  page: TenantAccountPage,
  finish: (
    outcome: AccountResultOutcome,
    removeRow: boolean,
  ) => AccountRunResult,
  since: Date = dependencies.clock.now(),
): Promise<AccountRunResult> {
  const found = await dependencies.mail.wait(since);

  if (found?.kind === "code" && (await page.enterCode(found.value))) {
    return await resumeAfterVerification(page, finish);
  }

  // Only an allowlisted ATS host is followed; anything else is the person's to open, never ours.
  if (found?.kind === "link" && isAllowedVerificationLink(found.value)) {
    await page.followLink(found.value);

    return await resumeAfterVerification(page, finish);
  }

  const pasted = await dependencies.person.requestCode({
    applicationId: attempt.applicationId,
  });

  if (
    pasted !== null &&
    pasted.trim() !== "" &&
    (await page.enterCode(pasted.trim()))
  ) {
    return await resumeAfterVerification(page, finish);
  }

  return finish("code_not_found", false);
}

async function resumeAfterVerification(
  page: TenantAccountPage,
  finish: (
    outcome: AccountResultOutcome,
    removeRow: boolean,
  ) => AccountRunResult,
): Promise<AccountRunResult> {
  const outcome = await page.readOutcome();

  if (outcome === "created") {
    const formRead = await page.readForm();

    finish("created", false);

    return { outcome: "created", formRead };
  }

  if (outcome === "verify_email") {
    return finish("code_not_found", false);
  }

  return finishFromOutcome(outcome, finish);
}

/**
 * Signs in with a stored account and reads the form. It never creates an account and never retries a refusal.
 *
 * @param dependencies The seams.
 * @param input The application whose tenant already has a stored account.
 * @returns The read form, or the person/challenge reason.
 */
export async function signInStoredAccount(
  dependencies: TenantAccountFlowDependencies,
  input: { applicationId: string },
): Promise<AccountRunResult> {
  const target = loadTarget(dependencies.database, input.applicationId);

  if (!isAccountFamily(target.ats)) {
    return { outcome: "failed", reason: "no_account" };
  }

  const { ats } = target;
  const account = dependencies.store.get(ats, target.tenant);
  const password = dependencies.store.passwordFor(ats, target.tenant);

  if (account === null || password === null) {
    return { outcome: "failed", reason: "no_account" };
  }

  let page: TenantAccountPage;

  try {
    page = await dependencies.browser.open({
      applyUrl: target.applyUrl,
      ats,
      tenant: target.tenant,
    });
  } catch {
    return { outcome: "failed", reason: "page_not_found" };
  }

  try {
    const challenge = await page.challenge();

    if (challenge.present) {
      const finished = await dependencies.person.liveView({
        applicationId: target.applicationId,
        page,
        reason: "captcha",
        waitMs: dependencies.liveViewWaitMs ?? ACCOUNT_LIVE_VIEW_WAIT_MS,
      });

      if (!finished) {
        return { outcome: "needs_person", reason: "captcha" };
      }
    }

    const outcome = await page.signIn({
      email: account.email,
      password,
    });

    if (outcome === "login_failed" || outcome === "password_refused") {
      return { outcome: "needs_person", reason: "login_failed" };
    }

    if (outcome === "locked") {
      return { outcome: "needs_person", reason: "login_failed" };
    }

    if (outcome === "account_exists") {
      return { outcome: "needs_person", reason: "account_exists" };
    }

    if (outcome === "verify_email") {
      return await verifyEmailForSignIn(
        dependencies,
        page,
        target.applicationId,
      );
    }

    const formRead = await page.readForm();

    dependencies.store.markLogin(ats, target.tenant);

    return { outcome: "existing", formRead };
  } finally {
    await page.close().catch(() => undefined);
  }
}

async function verifyEmailForSignIn(
  dependencies: TenantAccountFlowDependencies,
  page: TenantAccountPage,
  applicationId: string,
): Promise<AccountRunResult> {
  const found = await dependencies.mail.wait(dependencies.clock.now());

  if (found?.kind === "code" && (await page.enterCode(found.value))) {
    const formRead = await page.readForm();

    return { outcome: "existing", formRead };
  }

  if (found?.kind === "link" && isAllowedVerificationLink(found.value)) {
    await page.followLink(found.value);

    return { outcome: "existing", formRead: await page.readForm() };
  }

  const pasted = await dependencies.person.requestCode({ applicationId });

  if (
    pasted !== null &&
    pasted.trim() !== "" &&
    (await page.enterCode(pasted.trim()))
  ) {
    return { outcome: "existing", formRead: await page.readForm() };
  }

  return { outcome: "needs_person", reason: "code_not_found" };
}

function resultFor(outcome: AccountResultOutcome): AccountRunResult {
  if (outcome === "account_exists") {
    return { outcome: "needs_person", reason: "account_exists" };
  }

  if (
    outcome === "login_failed" ||
    outcome === "password_refused" ||
    outcome === "locked"
  ) {
    return { outcome: "needs_person", reason: "login_failed" };
  }

  if (outcome === "captcha") {
    return { outcome: "needs_person", reason: "captcha" };
  }

  if (outcome === "code_not_found" || outcome === "verify_email") {
    return { outcome: "needs_person", reason: "code_not_found" };
  }

  if (outcome === "posting_closed") {
    return { outcome: "failed", reason: "posting_closed" };
  }

  if (outcome === "terms_not_accepted") {
    return { outcome: "failed", reason: "terms_not_accepted" };
  }

  if (outcome === "page_not_found") {
    return { outcome: "failed", reason: "page_not_found" };
  }

  if (outcome === "unexpected") {
    return { outcome: "needs_person", reason: "login_failed" };
  }

  return { outcome: "failed", reason: "unknown" };
}

/**
 * The full flow for a caller that wants to await it (tests and a future scheduler); the route uses
 * `beginTenantAccount` plus `runTenantAccount` so it can answer `202` immediately.
 *
 * @param dependencies The seams.
 * @param input The application and its stored consent.
 * @returns The run result.
 */
export async function createTenantAccount(
  dependencies: TenantAccountFlowDependencies,
  input: { applicationId: string; consent: AccountConsent },
): Promise<AccountRunResult> {
  return await runTenantAccount(
    dependencies,
    beginTenantAccount(dependencies, input),
  );
}
