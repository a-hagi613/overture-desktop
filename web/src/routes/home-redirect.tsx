import { Navigate } from "react-router";

import { LoadingNote } from "../components/onboarding/loading-note.tsx";
import { copy } from "../lib/copy.ts";
import {
  progressOrDefault,
  useOnboardingProgress,
} from "../lib/onboarding-api.ts";
import { resumeStepFor } from "../lib/onboarding-flow.ts";

/**
 * Sends the user to the step they left off on, or into the app once onboarding has started (`docs/SPEC.md` §7.0).
 * @returns A redirect, or a short loading note while the engine answers.
 */
export function HomeRedirect() {
  const progress = useOnboardingProgress();

  if (progress.isPending) {
    return <LoadingNote label={copy.home.checking} />;
  }

  if (progress.isError) {
    return <LoadingNote label={copy.home.engineDown} />;
  }

  const next = resumeStepFor(progressOrDefault(progress.data));

  return (
    <Navigate
      replace
      to={next === "done" ? "/review" : `/onboarding/${next}`}
    />
  );
}
