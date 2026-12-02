import { copy } from "../../lib/copy.ts";
import type { OnboardingStep } from "../../lib/onboarding-flow.ts";
import { GapsStep } from "./gaps-step.tsx";
import { MatchesStep } from "./matches-step.tsx";
import { PlanStep } from "./plan-step.tsx";
import { PreferencesStep } from "./preferences-step.tsx";
import { ResumeStepWithNext } from "./resume-step-with-next.tsx";
import { SignInStep } from "./sign-in-step.tsx";

/**
 * The body of one step, with its next move wired.
 * @param props The step and what happens next.
 * @param props.step The step to show.
 * @param props.onNext Called when the step is done.
 * @param props.onRecovery Called after Start, to offer the recovery file.
 * @returns The step's screen.
 */
export function StepBody({
  step,
  onNext,
  onRecovery,
}: {
  step: OnboardingStep;
  onNext: () => void;
  onRecovery: () => void;
}) {
  if (step === "sign-in") {
    return <SignInStep onSignedIn={onNext} />;
  }

  if (step === "resume") {
    return <ResumeStepWithNext onNext={onNext} />;
  }

  if (step === "gaps") {
    return <GapsStep onSaved={onNext} />;
  }

  if (step === "preferences") {
    return (
      <PreferencesStep
        onSaved={onNext}
        submitLabel={copy.preferences.saveContinue}
      />
    );
  }

  if (step === "plan") {
    return <PlanStep onChosen={onNext} />;
  }

  return <MatchesStep onStarted={onRecovery} />;
}
