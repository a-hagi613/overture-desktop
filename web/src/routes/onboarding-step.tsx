import { useState } from "react";
import { Navigate, useLocation, useParams } from "react-router";

import { LoadingNote } from "../components/onboarding/loading-note.tsx";
import { OnboardingShell } from "../components/onboarding/onboarding-shell.tsx";
import { StepBody } from "../components/onboarding/step-body.tsx";
import { KeyMissingScreen } from "../components/settings/key-missing-screen.tsx";
import { RecoveryExportForm } from "../components/settings/recovery-section.tsx";
import { Button } from "../components/ui/button.tsx";
import { copy } from "../lib/copy.ts";
import { useOnboardingProgress } from "../lib/onboarding-api.ts";
import { isOnboardingStep, stepAfter } from "../lib/onboarding-flow.ts";

/**
 * The onboarding screen for one step (`docs/SPEC.md` §7.0). Unknown steps go back to the start of onboarding.
 * @returns The step, the recovery prompt, or a redirect.
 */
export function OnboardingStepRoute() {
  const { step } = useParams();
  const { pathname } = useLocation();
  const progress = useOnboardingProgress();
  const [target, setTarget] = useState<string | null>(null);

  // The route instance is reused across steps, so a finished redirect must not keep rendering <Navigate>.
  if (target !== null && target !== pathname) {
    return <Navigate replace to={target} />;
  }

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
            onClick={() => setTarget("/review")}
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
    return <KeyMissingScreen onStartFresh={() => setTarget("/onboarding")} />;
  }

  if (!isOnboardingStep(step)) {
    return <Navigate replace to="/onboarding" />;
  }

  if (progress.isPending) {
    return <LoadingNote label={copy.loading.onboarding} />;
  }

  const next = stepAfter(step);

  return (
    <OnboardingShell
      lede={copy.steps[step].lede}
      step={step}
      title={copy.steps[step].title}
    >
      <StepBody
        onNext={() => {
          setTarget(
            next === null ? "/onboarding/recovery" : `/onboarding/${next}`,
          );
        }}
        onRecovery={() => {
          setTarget("/onboarding/recovery");
        }}
        step={step}
      />
    </OnboardingShell>
  );
}
