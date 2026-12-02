import { describe, expect, test } from "bun:test";

import type { AccountBlock } from "@overture/shared";

import { EngineApiError } from "../../web/src/lib/engine-client.ts";
import { accountFailureOf, waitingRowOf } from "../../web/src/lib/accounts.ts";

const posting = {
  id: "app_1",
  company: "Example Corp",
  title: "Data Analyst",
  place: "Remote, US",
  applyUrl: "https://example.test/job/1",
};

/**
 * One account block with the given state, for the row rules.
 * @param state The account state.
 * @param email The account email, or null when none is set.
 * @returns The account block.
 */
function account(
  state: AccountBlock["state"],
  email: string | null = "person@example.test",
): AccountBlock {
  return { state, employer: "Example Corp", email, reason: null };
}

describe("waiting-for-account rows", () => {
  test("a job whose account has not been created yet is listed with its employer and email", () => {
    expect(waitingRowOf({ ...posting, account: account("none") })).toEqual({
      applicationId: "app_1",
      company: "Example Corp",
      title: "Data Analyst",
      place: "Remote, US",
      postingUrl: "https://example.test/job/1",
      employer: "Example Corp",
      email: "person@example.test",
      state: "none",
      reason: null,
    });
  });

  test("creating, needs-person and exists rows stay listed with their state", () => {
    for (const state of ["creating", "needs_person", "exists"] as const) {
      expect(waitingRowOf({ ...posting, account: account(state) })?.state).toBe(
        state,
      );
    }
  });

  test("a ready account leaves the panel", () => {
    expect(waitingRowOf({ ...posting, account: account("ready") })).toBeNull();
  });

  test("a job with no account block (not a Workday or SuccessFactors job) is not listed", () => {
    expect(waitingRowOf({ ...posting, account: null })).toBeNull();
    expect(waitingRowOf({ ...posting, account: undefined })).toBeNull();
  });

  test("a missing email is kept as null so the row can ask for one before the click", () => {
    expect(
      waitingRowOf({ ...posting, account: account("none", null) })?.email,
    ).toBeNull();
  });
});

/**
 * An engine refusal with the given status and code, as the engine client throws it.
 * @param status The HTTP status.
 * @param code The engine's error code.
 * @returns The error.
 */
function refusal(status: number, code: string): EngineApiError {
  return new EngineApiError(status, "http", code, code);
}

describe("account refusals", () => {
  test("a rate limit is a calm retry-later outcome", () => {
    expect(accountFailureOf(refusal(429, "account_rate_limited"))).toBe(
      "rate_limited",
    );
  });

  test("the 409 codes map to the outcome the row shows", () => {
    expect(accountFailureOf(refusal(409, "account_exists"))).toBe("exists");
    expect(accountFailureOf(refusal(409, "account_in_flight"))).toBe(
      "in_flight",
    );
    expect(accountFailureOf(refusal(409, "account_not_discovered"))).toBe(
      "not_discovered",
    );
  });

  test("a missing email and unaccepted terms have their own outcomes", () => {
    expect(accountFailureOf(refusal(422, "email_missing"))).toBe(
      "email_missing",
    );
    expect(accountFailureOf(refusal(422, "terms_not_accepted"))).toBe(
      "terms_not_accepted",
    );
  });

  test("anything else is a plain failure, never a guess", () => {
    expect(accountFailureOf(refusal(503, "account_unavailable"))).toBe(
      "failed",
    );
    expect(accountFailureOf(new Error("network down"))).toBe("failed");
  });
});
