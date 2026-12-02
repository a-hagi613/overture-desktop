/**
 * The onboarding steps and where a returning user resumes (`docs/SPEC.md` §7.0).
 *
 * Sign-in, resume, gaps and preferences are Overture's flow. The plan step then mirrors Overture's onboarding
 * plan choice: the trial is what every invited account starts on, and a paid plan opens Stripe Checkout in the
 * system browser and returns to the app. Progress comes from the engine, so leaving and coming back lands on the
 * same step.
 */

export const ONBOARDING_STEPS = [
  "sign-in",
  "resume",
  "gaps",
  "preferences",
  "plan",
  "matches",
] as const;

export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];

/** What the engine has recorded so far. `started` means the user pressed Start on the last step. */
export interface OnboardingProgress {
  signedIn: boolean;
  resumeUploaded: boolean;
  gapsDone: boolean;
  preferencesSaved: boolean;
  planChosen: boolean;
  started: boolean;
}

/**
 * The step a user should see next, given what is already recorded.
 * @param progress What the engine holds.
 * @returns The first unfinished step, or `"done"` once onboarding has started.
 */
export function resumeStepFor(
  progress: OnboardingProgress,
): OnboardingStep | "done" {
  if (progress.started) {
    return "done";
  }

  if (!progress.signedIn) {
    return "sign-in";
  }

  if (!progress.resumeUploaded) {
    return "resume";
  }

  if (!progress.gapsDone) {
    return "gaps";
  }

  if (!progress.preferencesSaved) {
    return "preferences";
  }

  if (!progress.planChosen) {
    return "plan";
  }

  return "matches";
}

/**
 * Whether a route parameter names one of the five steps.
 * @param value The route parameter.
 * @returns True for a step id.
 */
export function isOnboardingStep(
  value: string | undefined,
): value is OnboardingStep {
  return ONBOARDING_STEPS.some((step) => step === value);
}

/**
 * The step after this one.
 * @param step The current step.
 * @returns The next step, or null on the last step.
 */
export function stepAfter(step: OnboardingStep): OnboardingStep | null {
  const index = ONBOARDING_STEPS.indexOf(step);

  return ONBOARDING_STEPS[index + 1] ?? null;
}

/**
 * The step before this one.
 * @param step The current step.
 * @returns The previous step, or null on the first step.
 */
export function stepBefore(step: OnboardingStep): OnboardingStep | null {
  const index = ONBOARDING_STEPS.indexOf(step);

  return index > 0 ? (ONBOARDING_STEPS[index - 1] ?? null) : null;
}
