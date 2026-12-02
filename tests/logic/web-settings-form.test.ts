import { describe, expect, test } from "bun:test";

import {
  DAILY_APPLICATION_CAP,
  maxEditableDailyLimit,
  SettingsSchema,
} from "@overture/shared";

import {
  clampDailyLimit,
  settingsFromForm,
} from "../../web/src/lib/settings-form.ts";
import type { SettingsForm } from "../../web/src/lib/settings-form.ts";

/**
 * The highest daily limit a plan may be set to, as the shared plans define it.
 * @param kind The plan.
 * @returns The cap, never above the global cap.
 */
function planUpperBound(kind: "trial" | "owner"): number {
  return Math.min(
    maxEditableDailyLimit(kind) ?? DAILY_APPLICATION_CAP,
    DAILY_APPLICATION_CAP,
  );
}

const FORM: SettingsForm = {
  dailyLimitEnabled: true,
  dailyLimit: 4,
  guessHowDidYouHear: true,
  guessPreferredName: false,
  guessAge18Plus: true,
  keepAwake: true,
  scoreDailyLimit: 7,
  timeZone: "Europe/Dublin",
};

describe("settings form (SPEC §7.0, §8, §10.1)", () => {
  test("builds a Settings object that passes the shared contract", () => {
    const settings = settingsFromForm(FORM);

    expect(SettingsSchema.safeParse(settings).success).toBe(true);
    expect(settings.guessWhitelist).toEqual({
      howDidYouHear: true,
      preferredName: false,
      age18Plus: true,
    });
    expect(settings.keepAwake).toBe(true);
  });

  test("the daily limit is clamped to the plan's cap, never above it (§10.1)", () => {
    expect(clampDailyLimit("trial", 99)).toBe(planUpperBound("trial"));
    expect(clampDailyLimit("owner", 1000)).toBe(planUpperBound("owner"));
  });

  test("a limit is never below one", () => {
    expect(clampDailyLimit("owner", 0)).toBe(1);
    expect(clampDailyLimit("owner", -4)).toBe(1);
  });

  test("the global cap constant is the upper bound of the Settings schema", () => {
    expect(
      SettingsSchema.shape.dailyLimit.safeParse(DAILY_APPLICATION_CAP + 1)
        .success,
    ).toBe(false);
  });

  test("keeps the daily AI scoring cap as a whole number of cards, defaulting to ten", () => {
    expect(
      SettingsSchema.parse({
        ...settingsFromForm(FORM),
        scoreDailyLimit: undefined,
      }).scoreDailyLimit,
    ).toBe(10);
    expect(settingsFromForm(FORM).scoreDailyLimit).toBe(7);
    expect(
      SettingsSchema.safeParse({
        ...settingsFromForm(FORM),
        scoreDailyLimit: 0,
      }).success,
    ).toBe(false);
  });

  test("a disabled daily limit still stores a valid number", () => {
    const settings = settingsFromForm({ ...FORM, dailyLimitEnabled: false });

    expect(SettingsSchema.safeParse(settings).success).toBe(true);
    expect(settings.dailyLimitEnabled).toBe(false);
  });
});
