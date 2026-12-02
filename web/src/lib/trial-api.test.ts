import { describe, expect, test } from "bun:test";

import { startCardSetup, verifyTrialCard } from "./trial-api.ts";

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

describe("trial-api: the desktop refuses the missing trial route instead of faking a card check", () => {
  test("startCardSetup rejects with a plain reason", async () => {
    const message = await rejectionMessage(startCardSetup());

    expect(message).toContain("not available on this computer");
  });

  test("verifyTrialCard rejects instead of claiming granted or declined", async () => {
    const message = await rejectionMessage(verifyTrialCard("cs_test_123"));

    expect(message).toContain("not available on this computer");
  });
});
