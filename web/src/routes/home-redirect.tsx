import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Navigate } from "react-router";

import { LoadingNote } from "../components/onboarding/loading-note.tsx";
import { copy } from "../lib/copy.ts";
import {
  progressOrDefault,
  useOnboardingProgress,
} from "../lib/onboarding-api.ts";
import { resumeStepFor } from "../lib/onboarding-flow.ts";
import { listApplications } from "../lib/p7-api.ts";
import { applicationKeys } from "../lib/review-queries.ts";

/**
 * Sends the user to the step they left off on, or into the app once onboarding has started (`docs/SPEC.md` §7.0).
 *
 * Once onboarding is done the app opens on Home, as Overture does after sign-in.
 *
 * The review queue is prefetched while the onboarding check is in flight. After onboarding the redirect and the
 * first card therefore share one round trip instead of waiting for the progress answer before asking for cards.
 * @returns A redirect, or a short loading note while the engine answers.
 */
export function HomeRedirect() {
  const progress = useOnboardingProgress();
  const client = useQueryClient();

  useEffect(() => {
    const prefetch = async (): Promise<void> => {
      try {
        await client.query({
          queryKey: applicationKeys.list("ready"),
          queryFn: async () => listApplications("ready"),
        });
      } catch {
        // The redirect asks again; a prefetch miss must not delay or break it.
      }
    };

    void prefetch();
  }, [client]);

  if (progress.isPending) {
    return <LoadingNote label={copy.home.checking} />;
  }

  if (progress.isError) {
    return <LoadingNote label={copy.home.engineDown} />;
  }

  const next = resumeStepFor(progressOrDefault(progress.data));

  return (
    <Navigate replace to={next === "done" ? "/home" : `/onboarding/${next}`} />
  );
}
