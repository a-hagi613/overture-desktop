/**
 * The consent gate for Workday and SuccessFactors account creation
 * (`docs/design/workday-sf-accounts.md` §4.2).
 *
 * The action on a job is job-level consent to create one account with that employer and accept its
 * candidate-account terms. It is stored as one value-free `events` row, and it is the only way in: the flow takes
 * the stored consent as a required argument and refuses a missing, foreign or already-used one before the browser
 * is opened. The atomic row claim in `ats_accounts` decides the single winner; this gate proves the person asked.
 */

import { and, eq } from "drizzle-orm";

import { applications, jobs } from "@overture/shared/db/desktop-schema";

import type { Clock } from "../../core/clock.ts";
import type { EngineDatabase } from "../../db/open.ts";
import { readAccountEvents, writeAccountConsent } from "./records.ts";
import type { AccountConsent } from "./records.ts";
import type { AccountFamily } from "./store.ts";

/** The typed reasons the gate refuses, each with a 422 status at the route. */
export type AccountGateCode =
  "consent_missing" | "consent_mismatch" | "consent_used";

/** A refused gate; the route turns the code into copy and never opens a page. */
export class AccountGateError extends Error {
  readonly code: AccountGateCode;

  readonly status = 422;

  constructor(code: AccountGateCode, message: string) {
    super(message);
    this.name = "AccountGateError";
    this.code = code;
  }
}

/** What the gate needs: the database and a clock. */
export interface ConsentDependencies {
  database: EngineDatabase;
  clock: Clock;
  /** A source of consent ids; tests pass a fixed one. */
  newId?: (() => string) | undefined;
}

/** What a stored consent needs: the database only. */
export interface ConsentReadDependencies {
  database: EngineDatabase;
}

/** The coordinates a consent must match: one job, one family, one tenant. */
export interface ConsentTarget {
  applicationId: string;
  ats: AccountFamily;
  tenant: string;
  jobId: string;
}

/**
 * Records the person's click for one job after checking the job is still `discovered`.
 *
 * The row holds no email, password or posting text: only the family, tenant, job id, terms URL and the instant,
 * so it is safe in the append-only timeline. It is an audit record; the `ats_accounts` insert is the lock.
 *
 * @param dependencies The database, clock and optional id source.
 * @param input The job and the terms the person accepted.
 * @returns The stored consent.
 */
export function recordAccountConsent(
  dependencies: ConsentDependencies,
  input: ConsentTarget & { termsUrl: string },
): AccountConsent {
  const application = dependencies.database.db
    .select()
    .from(applications)
    .where(eq(applications.id, input.applicationId))
    .get();

  if (application?.state !== "discovered") {
    throw new AccountGateError(
      "consent_missing",
      "the application is not waiting for an account",
    );
  }

  const job = dependencies.database.db
    .select()
    .from(jobs)
    .where(and(eq(jobs.id, input.jobId), eq(jobs.id, application.jobId)))
    .get();

  if (
    job === undefined ||
    job.ats !== input.ats ||
    job.tenant !== input.tenant
  ) {
    throw new AccountGateError(
      "consent_mismatch",
      "the consent does not belong to this job",
    );
  }

  const consent: AccountConsent = {
    applicationId: input.applicationId,
    at: dependencies.clock.now().toISOString(),
    ats: input.ats,
    consentId: dependencies.newId?.() ?? crypto.randomUUID(),
    jobId: input.jobId,
    tenant: input.tenant,
    termsUrl: input.termsUrl,
  };

  writeAccountConsent(dependencies.database, consent);

  return consent;
}

/**
 * Refuses unless a stored, unused consent matches exactly this job and tenant.
 *
 * A consent for another job or tenant is `consent_mismatch`; a consent already claimed is `consent_used`; no
 * consent at all is `consent_missing`. When the caller names a consent it must be the stored one, so a made-up
 * object is refused. The caller must not open a browser before this returns.
 *
 * @param dependencies The database.
 * @param target The job and tenant about to be acted on.
 * @param consentId The consent the caller is presenting, when it has one.
 * @returns The stored consent the attempt may consume.
 */
export function requireAccountConsent(
  dependencies: ConsentReadDependencies,
  target: ConsentTarget,
  consentId?: string,
): AccountConsent {
  const stored = readAccountEvents(dependencies.database);

  const forApplication = stored.consents.filter(
    (consent) => consent.applicationId === target.applicationId,
  );

  if (forApplication.length === 0) {
    throw new AccountGateError(
      "consent_missing",
      "no consent was recorded for this job",
    );
  }

  const matching = forApplication.filter(
    (consent) =>
      consent.ats === target.ats &&
      consent.tenant === target.tenant &&
      consent.jobId === target.jobId,
  );

  if (matching.length === 0) {
    throw new AccountGateError(
      "consent_mismatch",
      "the stored consent is for another job or tenant",
    );
  }

  const isUsed = (consent: AccountConsent) =>
    stored.claims.some((claim) => claim.consentId === consent.consentId);

  if (consentId !== undefined) {
    const named = matching.find((consent) => consent.consentId === consentId);

    if (named === undefined) {
      throw new AccountGateError(
        "consent_missing",
        "the provided consent was not stored",
      );
    }

    if (isUsed(named)) {
      throw new AccountGateError(
        "consent_used",
        "this consent already authorised one attempt",
      );
    }

    return named;
  }

  const unused = matching.findLast((consent) => !isUsed(consent));

  if (unused === undefined) {
    throw new AccountGateError(
      "consent_used",
      "every consent for this job already authorised an attempt",
    );
  }

  return unused;
}
