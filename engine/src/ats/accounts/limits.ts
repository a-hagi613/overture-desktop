/**
 * Creation limits for Workday and SuccessFactors accounts (`docs/design/workday-sf-accounts.md` §8).
 *
 * The counters come from durable rows and events, never memory: at most three new accounts and ten creation
 * attempts per UTC day, one attempt per tenant per day, one creation at a time, and two minutes between creations.
 * A restart therefore cannot reset them. Every refusal happens before a browser opens.
 */

import { atsAccounts } from "@overture/shared/db/desktop-schema";

import type { Clock } from "../../core/clock.ts";
import type { EngineDatabase } from "../../db/open.ts";
import { readAccountEvents } from "./records.ts";
import type { AccountFamily } from "./store.ts";

/** At most this many new accounts per UTC day. */
export const ACCOUNT_DAILY_CREATIONS = 3;

/** At most this many creation attempts per UTC day, from consent rows. */
export const ACCOUNT_DAILY_ATTEMPTS = 10;

/** At most one attempt per tenant per UTC day. */
export const ACCOUNT_TENANT_DAILY_ATTEMPTS = 1;

/** At least this long between two creations. */
export const ACCOUNT_COOLDOWN_MS = 120_000;

/** Why a creation is refused before any page opens. */
export type AccountLimitCode = "account_in_flight" | "account_rate_limited";

/** One limit decision. */
export type AccountLimitDecision =
  | { allowed: true }
  | { allowed: false; code: AccountLimitCode; retryAfterMs: number };

/**
 * The instant a UTC day begins for a moment.
 *
 * @param now The moment.
 * @returns Midnight UTC on that date.
 */
function utcDayStart(now: Date): Date {
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
}

/**
 * Checks every creation limit for one tenant.
 *
 * @param dependencies The database and clock.
 * @param input The family and tenant about to be created.
 * @returns Allowed, or the typed refusal and how long to wait.
 */
export function checkAccountLimits(
  dependencies: { database: EngineDatabase; clock: Clock },
  input: { ats: AccountFamily; tenant: string; excludeConsentId?: string },
): AccountLimitDecision {
  const now = dependencies.clock.now();
  const dayStart = utcDayStart(now);
  const events = readAccountEvents(dependencies.database);

  // One creation at a time: a claim with no result owns the tenant until it finishes.
  const inFlight = events.claims.some(
    (claim) =>
      !events.results.some((result) => result.consentId === claim.consentId),
  );

  if (inFlight) {
    return {
      allowed: false,
      code: "account_in_flight",
      retryAfterMs: 30_000,
    };
  }

  const today = events.consents.filter(
    (consent) =>
      consent.consentId !== input.excludeConsentId &&
      new Date(consent.at).getTime() >= dayStart.getTime(),
  );

  if (today.length >= ACCOUNT_DAILY_ATTEMPTS) {
    return {
      allowed: false,
      code: "account_rate_limited",
      retryAfterMs: nextDay(now),
    };
  }

  const todayAtTenant = today.filter(
    (consent) => consent.ats === input.ats && consent.tenant === input.tenant,
  );

  if (todayAtTenant.length >= ACCOUNT_TENANT_DAILY_ATTEMPTS) {
    return {
      allowed: false,
      code: "account_rate_limited",
      retryAfterMs: nextDay(now),
    };
  }

  const createdToday = dependencies.database.db
    .select()
    .from(atsAccounts)
    .all()
    .filter(
      (row) =>
        row.ats === input.ats &&
        new Date(row.createdAt).getTime() >= dayStart.getTime(),
    );

  if (createdToday.length >= ACCOUNT_DAILY_CREATIONS) {
    return {
      allowed: false,
      code: "account_rate_limited",
      retryAfterMs: nextDay(now),
    };
  }

  // Two minutes between creations, measured from the newest claim that finished.
  const newestClaim = events.claims.findLast((claim) =>
    events.results.some((result) => result.consentId === claim.consentId),
  );

  if (newestClaim !== undefined) {
    const remaining =
      new Date(newestClaim.at).getTime() + ACCOUNT_COOLDOWN_MS - now.getTime();

    if (remaining > 0) {
      return {
        allowed: false,
        code: "account_rate_limited",
        retryAfterMs: remaining,
      };
    }
  }

  return { allowed: true };
}

/**
 * How long until the next UTC day begins.
 *
 * @param now The moment.
 * @returns The remaining milliseconds.
 */
function nextDay(now: Date): number {
  return utcDayStart(now).getTime() + 24 * 60 * 60 * 1000 - now.getTime();
}
