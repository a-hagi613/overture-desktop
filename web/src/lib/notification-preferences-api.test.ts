import { describe, expect, test } from "bun:test";

import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  fetchNotificationPreferences,
  NOTIFICATION_PREFERENCE_KEYS,
  saveNotificationPreference,
} from "./notification-preferences-api.ts";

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

describe("notification-preferences-api: defaults until a store exists", () => {
  test("every kind starts on, exactly as the documented default", async () => {
    const preferences = await fetchNotificationPreferences();

    expect(preferences).toEqual(DEFAULT_NOTIFICATION_PREFERENCES);
    expect(Object.keys(preferences).toSorted()).toEqual(
      [...NOTIFICATION_PREFERENCE_KEYS].toSorted(),
    );
    expect(Object.values(preferences).every(Boolean)).toBe(true);
  });

  test("saving a switch rejects rather than pretending the server kept it", async () => {
    const message = await rejectionMessage(
      saveNotificationPreference({ enabled: false, kind: "ready" }),
    );

    expect(message).toContain("not available on this computer");
  });
});
