/**
 * The pure rules behind the "Waiting for an account" panel (`docs/design/workday-sf-accounts.md` §4.1, §4.3).
 *
 * A row exists while the job's account block is present and not `ready`. The engine decides the state; this module
 * only turns an engine refusal into the outcome the row shows, so the screen never guesses a reason.
 */

import type { AccountBlock, ApplicationDetail } from "@overture/shared";

import { EngineApiError } from "./engine-client.ts";

/** The engine's `family` filter that holds the Workday and SuccessFactors bundle (`shared/src/ats.ts`). */
export const ACCOUNT_FAMILY = "accounts";

/** One job waiting for an account, as the panel shows it. */
export interface WaitingAccountRow {
  applicationId: string;
  company: string;
  title: string;
  place: string | null;
  /** The public posting the person can open to read it. */
  postingUrl: string;
  employer: string;
  /** The account email that would be used, or null when Settings has none. */
  email: string | null;
  state: Exclude<AccountBlock["state"], "ready">;
  reason: NonNullable<AccountBlock["reason"]> | null;
}

/** The posting fields and account block a row needs, read from one application detail. */
export type WaitingAccountInput = Pick<
  ApplicationDetail,
  "id" | "company" | "title" | "place" | "applyUrl"
> & { account?: AccountBlock | null | undefined };

/** Why a create-account request did not start, as the row says it. */
export type AccountFailure =
  | "rate_limited"
  | "exists"
  | "in_flight"
  | "not_discovered"
  | "email_missing"
  | "terms_not_accepted"
  | "failed";

/**
 * The panel row for one application, or null when it does not belong in the panel.
 * @param input The posting fields and the account block from the detail read.
 * @returns The row, or null when there is no account block or the account is ready.
 */
export function waitingRowOf(
  input: WaitingAccountInput,
): WaitingAccountRow | null {
  const { account } = input;

  if (account === null || account === undefined || account.state === "ready") {
    return null;
  }

  return {
    applicationId: input.id,
    company: input.company,
    title: input.title,
    place: input.place,
    postingUrl: input.applyUrl,
    employer: account.employer,
    email: account.email,
    state: account.state,
    reason: account.reason ?? null,
  };
}

/** The engine's refusal codes that the panel turns into an outcome. Any other code is a plain failure. */
const FAILURE_BY_CODE = new Map<string, AccountFailure>([
  ["account_rate_limited", "rate_limited"],
  ["account_exists", "exists"],
  ["account_in_flight", "in_flight"],
  ["account_not_discovered", "not_discovered"],
  ["email_missing", "email_missing"],
  ["terms_not_accepted", "terms_not_accepted"],
]);

/**
 * Maps an engine refusal to the outcome the row shows. Anything unknown is a plain failure.
 * @param error The error the create-account request threw.
 * @returns The outcome for the row.
 */
export function accountFailureOf(error: Error): AccountFailure {
  if (!(error instanceof EngineApiError) || error.code === null) {
    return "failed";
  }

  return FAILURE_BY_CODE.get(error.code) ?? "failed";
}
