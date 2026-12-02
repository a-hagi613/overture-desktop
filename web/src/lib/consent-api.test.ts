import { describe, expect, test } from "bun:test";

import {
  acceptConsent,
  fetchConsent,
  fetchConsentVersions,
} from "./consent-api.ts";

/**
 * @param promise The promise expected to reject.
 * @returns The rejection message.
 */
async function rejectionMessage(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    return error instanceof Error ? error.message : "";
  }

  return "";
}

describe("consent-api: an empty record, never an invented acceptance", () => {
  test("fetchConsent reports nothing accepted and no published version", async () => {
    const state = await fetchConsent();

    expect(state.accepted).toBeNull();
    expect(state.current.version).toBe("");
    expect(state.current.text).toBe("");
  });

  test("fetchConsentVersions is empty", async () => {
    expect(await fetchConsentVersions()).toEqual([]);
  });

  test("acceptConsent rejects so terms are never silently recorded", async () => {
    const message = await rejectionMessage(acceptConsent(""));

    expect(message).toContain("not available on this computer");
  });
});
