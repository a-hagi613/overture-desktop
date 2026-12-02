import { Navigate, useNavigate, useParams } from "react-router";

import { LoadingNote } from "../components/onboarding/loading-note.tsx";
import { OnboardingShell } from "../components/onboarding/onboarding-shell.tsx";
import { StepBody } from "../components/onboarding/step-body.tsx";
import { KeyMissingScreen } from "../components/settings/key-missing-screen.tsx";
import { RecoveryExportForm } from "../components/settings/recovery-section.tsx";
import { Button } from "../components/ui/button.tsx";
import { copy } from "../lib/copy.ts";
import { useOnboardingProgress } from "../lib/onboarding-api.ts";
import { isOnboardingStep, stepAfter } from "../lib/onboarding-flow.ts";
import type { OnboardingStep } from "../lib/onboarding-flow.ts";

/** The step a Back control returns to. Resume has none: sign-in is already done, as in Overture. */
const BACK_TO: Partial<Record<OnboardingStep, string>> = {
  gaps: "/onboarding/resume",
  matches: "/onboarding/plan",
  plan: "/onboarding/preferences",
  preferences: "/onboarding/gaps",
};

/**
 * The onboarding screen for one step (`docs/SPEC.md` §7.0). Unknown steps go back to the start of onboarding.
 * Every step transition is a history entry, so the browser's Back and Forward move between steps and each step
 * reloads the answers it already saved, the way Overture's onboarding does.
 * @returns The step, the recovery prompt, or a redirect.
 */
export function OnboardingStepRoute() {
  const { step } = useParams();
  const navigate = useNavigate();
  const progress = useOnboardingProgress();

  if (step === "recovery") {
    return (
      <div className="space-y-8">
        <header className="space-y-3">
          <h1
            className="font-serif text-[44px] leading-tight text-foreground focus:outline-none"
            ref={(node) => {
              node?.focus();
            }}
            tabIndex={-1}
          >
            {copy.recovery.title}
          </h1>
          <p className="max-w-prose text-base leading-relaxed text-muted-foreground">
            {copy.recovery.lede}
          </p>
        </header>
        <RecoveryExportForm />
        <div className="flex justify-end">
          <Button
            onClick={() => {
              void navigate("/review");
            }}
            size="lg"
            testId="finish-onboarding"
          >
            {copy.recovery.finish}
          </Button>
        </div>
      </div>
    );
  }

  if (step === "key-missing") {
    return (
      <KeyMissingScreen
        onStartFresh={() => {
          void navigate("/onboarding");
        }}
      />
    );
  }

  if (!isOnboardingStep(step)) {
    return <Navigate replace to="/onboarding" />;
  }

  if (progress.isPending) {
    return <LoadingNote label={copy.loading.onboarding} />;
  }

  const next = stepAfter(step);
  const backTo = BACK_TO[step] ?? null;

  return (
    <OnboardingShell
      backControl={
        backTo === null ? null : (
          <a
            className="inline-flex w-fit items-center gap-2 text-sm font-semibold text-muted-foreground transition hover:text-foreground"
            href={backTo}
            onClick={(event) => {
              event.preventDefault();
              void navigate(backTo);
            }}
          >
            {copy.shell.back}
          </a>
        )
      }
      lede={copy.steps[step].lede}
      step={step}
      title={copy.steps[step].title}
    >
      <StepBody
        onNext={() => {
          void navigate(
            next === null ? "/onboarding/recovery" : `/onboarding/${next}`,
          );
        }}
        onRecovery={() => {
          void navigate("/onboarding/recovery");
        }}
        step={step}
      />
    </OnboardingShell>
  );
}
