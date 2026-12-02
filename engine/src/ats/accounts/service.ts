/**
 * The HTTP-facing account service (`docs/design/workday-sf-accounts.md` §4.3).
 *
 * The route needs a deterministic answer (`202` or a typed refusal) before the page work starts, and the detail
 * read needs the additive `account` block. This module reads the application and job, records the person's
 * consent, claims the tenant and then hands the run to the caller; it never exposes the password or page text.
 */

import { eq } from "drizzle-orm";

import type { AccountBlock } from "@overture/shared/api";
import { isAts } from "@overture/shared/ats";
import {
  applications,
  companies,
  jobs,
} from "@overture/shared/db/desktop-schema";

import { recordAccountConsent } from "./consent.ts";
import {
  AccountFlowError,
  beginTenantAccount,
  runTenantAccount,
  signInStoredAccount,
} from "./flow.ts";
import type {
  AccountRunResult,
  TenantAccountFlowDependencies,
} from "./flow.ts";
import { readAccountEvents } from "./records.ts";
import { isAccountFamily } from "./store.ts";

/** The account surface the route and the detail read share. */
export interface TenantAccountService {
  /**
   * Records the consent and claims the tenant, or throws a typed refusal before any page opens.
   *
   * @param applicationId The job's application.
   * @param input The terms URL to record, when the UI has one.
   * @returns The background run; the route answers `202` immediately.
   */
  request: (
    applicationId: string,
    input?: { termsUrl?: string | undefined },
  ) => { run: Promise<AccountRunResult> };
  /** Prep's sign-in path: one attempt with a stored account, never a creation. */
  signIn: (applicationId: string) => Promise<AccountRunResult>;
  /** The additive detail block, or null when the job's family has no accounts. */
  view: (applicationId: string) => AccountBlock | null;
}

interface AccountTarget {
  applicationId: string;
  applyUrl: string;
  ats: string;
  company: string;
  jobId: string;
  state: string;
  tenant: string;
}

function readTarget(
  database: TenantAccountFlowDependencies["database"],
  applicationId: string,
): AccountTarget | null {
  const row = database.db
    .select({
      applicationId: applications.id,
      applyUrl: jobs.applyUrl,
      ats: jobs.ats,
      company: companies.name,
      jobId: jobs.id,
      state: applications.state,
      tenant: jobs.tenant,
    })
    .from(applications)
    .innerJoin(jobs, eq(jobs.id, applications.jobId))
    .leftJoin(companies, eq(companies.id, jobs.companyId))
    .where(eq(applications.id, applicationId))
    .get();

  if (row === undefined) {
    return null;
  }

  return { ...row, company: row.company ?? row.tenant };
}

/**
 * Builds the account service over the flow seams.
 *
 * @param dependencies The database, store, clock, browser, mail and person seams.
 * @returns The service the routes and the detail read use.
 */
export function createTenantAccountService(
  dependencies: TenantAccountFlowDependencies,
): TenantAccountService {
  return {
    request: (applicationId, input) => {
      const target = readTarget(dependencies.database, applicationId);

      if (
        target?.state !== "discovered" ||
        !isAts(target.ats) ||
        !isAccountFamily(target.ats)
      ) {
        throw new AccountFlowError(409, "account_not_discovered");
      }

      const { ats } = target;

      // §4.2: the consent audit row and the claim are one transaction, so a crash cannot leave a claim without
      // evidence or an audit row without a claim. The page work starts only after both commit.
      const attempt = dependencies.database.sqlite.transaction(() => {
        const consent = recordAccountConsent(
          { clock: dependencies.clock, database: dependencies.database },
          {
            applicationId,
            ats,
            jobId: target.jobId,
            termsUrl: input?.termsUrl ?? target.applyUrl,
            tenant: target.tenant,
          },
        );

        return beginTenantAccount(dependencies, {
          applicationId,
          consent,
        });
      })();

      return { run: runTenantAccount(dependencies, attempt) };
    },
    signIn: async (applicationId) =>
      await signInStoredAccount(dependencies, { applicationId }),
    view: (applicationId) => {
      const target = readTarget(dependencies.database, applicationId);

      if (
        target === null ||
        !isAts(target.ats) ||
        !isAccountFamily(target.ats)
      ) {
        return null;
      }

      const { ats } = target;
      const events = readAccountEvents(dependencies.database);

      const claims = events.claims.filter(
        (claim) => claim.applicationId === applicationId,
      );

      const results = events.results.filter(
        (result) => result.applicationId === applicationId,
      );

      const inFlight = claims.some(
        (claim) =>
          !results.some((result) => result.consentId === claim.consentId),
      );

      const latest = results.at(-1);

      if (inFlight) {
        return {
          email: dependencies.email(),
          employer: target.company,
          reason: null,
          state: "creating",
        };
      }

      if (latest?.outcome === "created") {
        return {
          email: dependencies.email(),
          employer: target.company,
          reason: null,
          state: "ready",
        };
      }

      if (latest !== undefined) {
        const reason = needsYouReasonFor(latest.outcome);

        if (reason !== null) {
          return {
            email: dependencies.email(),
            employer: target.company,
            reason,
            state: "needs_person",
          };
        }
      }

      if (dependencies.store.get(ats, target.tenant) !== null) {
        return {
          email: dependencies.email(),
          employer: target.company,
          reason: null,
          state: "exists",
        };
      }

      return {
        email: dependencies.email(),
        employer: target.company,
        reason: null,
        state: "none",
      };
    },
  };
}

function needsYouReasonFor(
  outcome: string,
): "captcha" | "code_not_found" | "login_failed" | "account_exists" | null {
  if (outcome === "account_exists") {
    return "account_exists";
  }

  if (outcome === "captcha") {
    return "captcha";
  }

  if (outcome === "code_not_found" || outcome === "verify_email") {
    return "code_not_found";
  }

  if (
    outcome === "login_failed" ||
    outcome === "password_refused" ||
    outcome === "locked" ||
    outcome === "unknown"
  ) {
    return "login_failed";
  }

  return null;
}
