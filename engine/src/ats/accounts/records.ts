/**
 * The durable audit rows behind the Workday/SuccessFactors account flow
 * (`docs/design/workday-sf-accounts.md` §4.2, §8).
 *
 * Three value-free event kinds record the account's life:
 *
 * - `account_consent` — the person clicked the action for one job and accepted the employer's candidate-account
 *   terms. It carries the family, tenant, job id and terms URL, and never an email, password or page text.
 * - `account_claim` — the atomic one-attempt marker, written in the same transaction as the `ats_accounts` insert.
 * - `account_result` — the outcome the page produced, after the attempt finished.
 *
 * Everything here is append-only. The creation limits and the single-use gate are derived from these rows, so a
 * restart cannot reset them and no new table or migration is needed.
 */

import { inArray } from "drizzle-orm";
import { z } from "zod";

import { events } from "@overture/shared/db/desktop-schema";

import type { EngineDatabase } from "../../db/open.ts";

export const ACCOUNT_CONSENT_KIND = "account_consent";
export const ACCOUNT_CLAIM_KIND = "account_claim";
export const ACCOUNT_RESULT_KIND = "account_result";

/** The outcome names the result row records; never page text. */
export const ACCOUNT_RESULT_OUTCOMES = [
  "created",
  "account_exists",
  "login_failed",
  "password_refused",
  "locked",
  "unknown",
  "verify_email",
  "captcha",
  "code_not_found",
  "posting_closed",
  "terms_not_accepted",
  "page_not_found",
  "unexpected",
] as const;

const FamilySchema = z.enum(["workday", "successfactors"]);

/** One stored consent, exactly as `events.data` holds it. */
const ConsentSchema = z.object({
  applicationId: z.string().min(1),
  at: z.string().min(1),
  ats: FamilySchema,
  consentId: z.string().min(1),
  jobId: z.string().min(1),
  tenant: z.string().min(1),
  termsUrl: z.string().min(1),
});

export type AccountConsent = z.infer<typeof ConsentSchema>;

/** One claimed creation; the consent it consumed and the tenant it claimed. */
const ClaimSchema = ConsentSchema.omit({ termsUrl: true });

export type AccountClaim = z.infer<typeof ClaimSchema>;

export type AccountResultOutcome = (typeof ACCOUNT_RESULT_OUTCOMES)[number];

/** One finished attempt. */
const ResultSchema = ClaimSchema.extend({
  outcome: z.enum(ACCOUNT_RESULT_OUTCOMES),
});

export type AccountResult = z.infer<typeof ResultSchema>;

/** Every account event the database holds, parsed once. */
export interface AccountEvents {
  consents: AccountConsent[];
  claims: AccountClaim[];
  results: AccountResult[];
}

/**
 * Parses one stored event's JSON with a schema, so untrusted rows cannot become a guessed shape.
 *
 * @param data The `events.data` text.
 * @param schema The value's schema.
 * @returns The parsed value, or null when the row is not that shape.
 */
function parseRow<T>(data: string, schema: z.ZodType<T>): T | null {
  try {
    return schema.parse(JSON.parse(data));
  } catch {
    return null;
  }
}

/**
 * Reads every account consent, claim and result in one scan.
 *
 * @param database The engine database.
 * @returns The three lists, oldest first.
 */
export function readAccountEvents(database: EngineDatabase): AccountEvents {
  const consents: AccountConsent[] = [];
  const claims: AccountClaim[] = [];
  const results: AccountResult[] = [];

  const rows = database.db
    .select()
    .from(events)
    .where(
      inArray(events.kind, [
        ACCOUNT_CONSENT_KIND,
        ACCOUNT_CLAIM_KIND,
        ACCOUNT_RESULT_KIND,
      ]),
    )
    .all();

  for (const row of rows) {
    if (row.kind === ACCOUNT_CONSENT_KIND) {
      const consent = parseRow(row.data, ConsentSchema);

      if (consent !== null) {
        consents.push(consent);
      }
    } else if (row.kind === ACCOUNT_CLAIM_KIND) {
      const claim = parseRow(row.data, ClaimSchema);

      if (claim !== null) {
        claims.push(claim);
      }
    } else if (row.kind === ACCOUNT_RESULT_KIND) {
      const result = parseRow(row.data, ResultSchema);

      if (result !== null) {
        results.push(result);
      }
    }
  }

  return { claims, consents, results };
}

/**
 * Appends one consent row without any secret.
 *
 * @param database The engine database.
 * @param consent The consent to store.
 */
export function writeAccountConsent(
  database: EngineDatabase,
  consent: AccountConsent,
): void {
  database.db
    .insert(events)
    .values({
      applicationId: consent.applicationId,
      at: consent.at,
      data: JSON.stringify(consent),
      kind: ACCOUNT_CONSENT_KIND,
    })
    .run();
}

/**
 * Appends the claim row; the caller wraps this and the `ats_accounts` insert in one transaction.
 *
 * @param database The engine database.
 * @param claim The claim to store.
 */
export function writeAccountClaim(
  database: EngineDatabase,
  claim: AccountClaim,
): void {
  database.db
    .insert(events)
    .values({
      applicationId: claim.applicationId,
      at: claim.at,
      data: JSON.stringify(claim),
      kind: ACCOUNT_CLAIM_KIND,
    })
    .run();
}

/**
 * Appends the value-free result of one attempt.
 *
 * @param database The engine database.
 * @param result The result to store.
 */
export function writeAccountResult(
  database: EngineDatabase,
  result: AccountResult,
): void {
  database.db
    .insert(events)
    .values({
      applicationId: result.applicationId,
      at: result.at,
      data: JSON.stringify(result),
      kind: ACCOUNT_RESULT_KIND,
    })
    .run();
}
