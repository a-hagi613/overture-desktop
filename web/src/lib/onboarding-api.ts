/**
 * Onboarding's engine calls. Every request path is one of `ONBOARDING_ENGINE_ROUTES`, and every response is parsed
 * with the canonical `@overture/shared` schema, so the web app and the engine cannot drift apart (`docs/SPEC.md`
 * §7.0, §15).
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  FactsResponseSchema,
  MatchCountResponseSchema,
  ONBOARDING_ENGINE_ROUTES,
  OnboardingProgressSchema,
  OnboardingStartResponseSchema,
  PlacesResponseSchema,
  ResumeReviewSchema,
  SearchProfilesSchema,
} from "@overture/shared";
import type { FactValues, ResumeReview, SearchProfile } from "@overture/shared";

import { useMe } from "./desktop-sign-in.ts";
import { EngineApiError } from "./engine-client.ts";
import { engineClient } from "./engine.ts";
import type { OnboardingProgress } from "./onboarding-flow.ts";

export type { Place, ResumeReview } from "@overture/shared";

const ONBOARDING_PATHS: ReadonlySet<string> = new Set(
  ONBOARDING_ENGINE_ROUTES.map((route) => route.path),
);

/**
 * Checks that a request path is an onboarding route in the shared catalogue, so an unlisted route fails loudly.
 * @param path The request path, with an optional query string.
 * @returns The same path.
 */
function onboardingPath(path: string): string {
  const base = path.split("?")[0] ?? path;

  if (!ONBOARDING_PATHS.has(base)) {
    throw new Error(`not an onboarding route: ${base}`);
  }

  return path;
}

const progressKey = ["onboarding", "progress"] as const;
const factsKey = ["facts"] as const;

/**
 * @returns Onboarding progress as the engine holds it.
 */
export function useEngineProgress() {
  return useQuery({
    queryKey: progressKey,
    queryFn: async () =>
      engineClient().request(
        "GET",
        onboardingPath("/api/v1/onboarding"),
        OnboardingProgressSchema,
      ),
  });
}

/**
 * Onboarding progress with the server's sign-in state merged in: a signed-in account counts as signed in even
 * before the engine has recorded it.
 * @returns The merged progress and the query's loading and error state.
 */
export function useOnboardingProgress() {
  const engine = useEngineProgress();
  const me = useMe();

  const progress: OnboardingProgress | undefined = engine.data
    ? { ...engine.data, signedIn: engine.data.signedIn || me.isSuccess }
    : undefined;

  // `/v1/me` only adds the signed-in flag; it never holds the screen back, so a slow server cannot blank the step.
  return {
    data: progress,
    isPending: engine.isPending,
    isError: engine.isError,
  };
}

/**
 * @returns A mutation that records the plan step as seen and chosen.
 */
export function useMarkPlanChosen() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async () =>
      engineClient().request(
        "POST",
        onboardingPath("/api/v1/onboarding/plan"),
        OnboardingStartResponseSchema,
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: progressKey });
    },
  });
}

/**
 * @returns The confirmed facts the engine holds.
 */
export function useFacts() {
  return useQuery({
    queryKey: factsKey,
    queryFn: async () =>
      engineClient().request(
        "GET",
        onboardingPath("/api/v1/facts"),
        FactsResponseSchema,
      ),
  });
}

/**
 * @returns A mutation that saves confirmed facts and refreshes progress.
 */
export function useSaveFacts() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (facts: FactValues) =>
      engineClient().request(
        "PUT",
        onboardingPath("/api/v1/facts"),
        FactsResponseSchema,
        { body: { facts } },
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: progressKey });
      await queryClient.invalidateQueries({ queryKey: factsKey });
    },
  });
}

/**
 * @returns A mutation that uploads one resume PDF and returns the facts and lines it contains.
 */
export function useUploadResume() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (pdfBase64: string): Promise<ResumeReview> =>
      engineClient().request(
        "POST",
        onboardingPath("/api/v1/resume"),
        ResumeReviewSchema,
        { body: { pdfBase64 } },
      ),
    onSuccess: async (review) => {
      // The stored read is the same resume, so returning to the step shows it without another upload.
      queryClient.setQueryData(storedResumeKey, review);
      await queryClient.invalidateQueries({ queryKey: progressKey });
    },
  });
}

const storedResumeKey = ["resume", "stored"] as const;

/**
 * @returns The resume already on file, or null before one has been uploaded. Reading it lets Back and Forward show
 * the same lines and facts the upload showed (`docs/SPEC.md` §7.0 step 2).
 */
export function useStoredResume() {
  return useQuery({
    queryKey: storedResumeKey,
    queryFn: async (): Promise<ResumeReview | null> => {
      try {
        return await engineClient().request(
          "GET",
          onboardingPath("/api/v1/resume"),
          ResumeReviewSchema,
        );
      } catch (error) {
        if (error instanceof EngineApiError && error.status === 404) {
          return null;
        }

        throw error;
      }
    },
    retry: false,
    staleTime: Infinity,
  });
}

/**
 * @returns The saved search profiles, shared with Settings → Preferences so both screens read the same answer.
 */
export function useSearchProfiles() {
  return useQuery({
    queryKey: ["search-profiles"],
    queryFn: async () =>
      engineClient().request(
        "GET",
        "/api/v1/search-profiles",
        SearchProfilesSchema,
      ),
  });
}

/**
 * @param query What the user typed in the place picker.
 * @returns FreeHire places matching the query. Places are never hard-coded (`docs/SPEC.md` §7.0).
 */
export function usePlaceSearch(query: string) {
  const trimmed = query.trim();

  return useQuery({
    queryKey: ["places", trimmed],
    enabled: trimmed.length >= 2,
    queryFn: async () =>
      engineClient().request(
        "GET",
        onboardingPath(`/api/v1/places?q=${encodeURIComponent(trimmed)}`),
        PlacesResponseSchema,
      ),
  });
}

/**
 * @param profile The search profile as the user has it so far, or null while the draft is incomplete.
 * @returns The number of open jobs that match it right now (the live count on the Preferences step).
 */
export function useMatchCount(profile: SearchProfile | null) {
  // The count is the FreeHire query, which only reads the role and place facets. Work mode and excluded
  // employers never narrow it (§7.1), so typing the current employer must not trigger another search.
  const searchKey =
    profile === null
      ? null
      : { places: [...profile.places], titles: [...profile.titles] };

  return useQuery({
    queryKey: ["matches", "count", searchKey],
    enabled: profile !== null,
    queryFn: async () =>
      engineClient().request(
        "POST",
        onboardingPath("/api/v1/matches/count"),
        MatchCountResponseSchema,
        {
          body: { profile },
        },
      ),
  });
}

/**
 * @returns A mutation that records the account the server confirmed as signed in, so the next launch resumes
 * past the sign-in step even while the server is offline (`docs/SPEC.md` §7.0).
 */
export function useMarkSignedIn() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async () =>
      engineClient().request(
        "POST",
        onboardingPath("/api/v1/onboarding/signed-in"),
        OnboardingStartResponseSchema,
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: progressKey });
    },
  });
}

/**
 * @returns A mutation that marks onboarding started, after the user presses Start on the last step.
 */
export function useStartOnboarding() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async () =>
      engineClient().request(
        "POST",
        onboardingPath("/api/v1/onboarding/start"),
        OnboardingStartResponseSchema,
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: progressKey });
    },
  });
}

/**
 * @param progress The merged progress, or undefined while it loads.
 * @returns The progress, with every step unfinished when nothing has loaded yet.
 */
export function progressOrDefault(
  progress: OnboardingProgress | undefined,
): OnboardingProgress {
  return (
    progress ?? {
      signedIn: false,
      resumeUploaded: false,
      gapsDone: false,
      preferencesSaved: false,
      planChosen: false,
      started: false,
    }
  );
}
