import {
  DAILY_APPLICATION_CAP,
  MAX_SCORE_DAILY_LIMIT,
  maxEditableDailyLimit,
  SettingsSchema,
} from "@overture/shared";
import type { PlanKind, Settings } from "@overture/shared";

/** The Settings screen's controls, before they are checked and saved. */
export interface SettingsForm {
  dailyLimitEnabled: boolean;
  dailyLimit: number;
  guessHowDidYouHear: boolean;
  guessPreferredName: boolean;
  guessAge18Plus: boolean;
  keepAwake: boolean;
  scoreDailyLimit: number;
  timeZone: string;
}

const MIN_DAILY_LIMIT = 1;

/**
 * The highest daily limit the user may set on this plan (`docs/SPEC.md` §10.1).
 * @param plan The account's plan.
 * @returns The plan's cap, never above the global cap.
 */
function editableUpperBound(plan: PlanKind): number {
  return Math.min(
    maxEditableDailyLimit(plan) ?? DAILY_APPLICATION_CAP,
    DAILY_APPLICATION_CAP,
  );
}

/**
 * The highest daily limit a plan allows, for display next to the control.
 * @param plan The account's plan.
 * @returns A whole number, never above the global cap.
 */
export function maxDailyLimitFor(plan: PlanKind): number {
  return editableUpperBound(plan);
}

/**
 * Clamps a requested daily limit to what the plan allows.
 * @param plan The account's plan.
 * @param requested The number the user typed.
 * @returns A whole number from one up to the plan's cap.
 */
export function clampDailyLimit(plan: PlanKind, requested: number): number {
  const whole = Math.round(
    Number.isFinite(requested) ? requested : MIN_DAILY_LIMIT,
  );

  return Math.min(Math.max(whole, MIN_DAILY_LIMIT), editableUpperBound(plan));
}

/**
 * Builds the Settings object the engine stores, checked against the shared contract.
 * @param form The Settings controls.
 * @returns A `Settings` object. Throws if the form cannot be a valid Settings object.
 */
export function settingsFromForm(form: SettingsForm): Settings {
  return SettingsSchema.parse({
    dailyLimitEnabled: form.dailyLimitEnabled,
    dailyLimit: Math.min(
      Math.max(Math.round(form.dailyLimit), MIN_DAILY_LIMIT),
      DAILY_APPLICATION_CAP,
    ),
    guessWhitelist: {
      howDidYouHear: form.guessHowDidYouHear,
      preferredName: form.guessPreferredName,
      age18Plus: form.guessAge18Plus,
    },
    keepAwake: form.keepAwake,
    scoreDailyLimit: Math.min(
      Math.max(Math.round(form.scoreDailyLimit), MIN_DAILY_LIMIT),
      MAX_SCORE_DAILY_LIMIT,
    ),
    timeZone: form.timeZone,
  });
}

/**
 * Converts the engine's settings into the form's shape.
 * @param settings The settings the engine holds.
 * @returns The form values.
 */
export function formFromSettings(settings: Settings): SettingsForm {
  return {
    dailyLimitEnabled: settings.dailyLimitEnabled,
    dailyLimit: settings.dailyLimit,
    guessHowDidYouHear: settings.guessWhitelist.howDidYouHear,
    guessPreferredName: settings.guessWhitelist.preferredName,
    guessAge18Plus: settings.guessWhitelist.age18Plus,
    keepAwake: settings.keepAwake,
    scoreDailyLimit: settings.scoreDailyLimit,
    timeZone: settings.timeZone,
  };
}
