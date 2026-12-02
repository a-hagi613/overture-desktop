/**
 * Onboarding's engine calls.
 *
 * PENDING CONTRACT: `docs/SPEC.md` §15 lists no route for onboarding progress, facts, resume upload, places, or
 * recovery. The schemas below are this package's proposal and are not yet in `/shared`. Once the orchestrator
 * decides the shape, they move to `shared/src/api.ts` and this file imports them from there.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";

import { FACT_KEYS } from "@overture/shared";
import type { FactValues, SearchProfile } from "@overture/shared";

import { useMe } from "./desktop-sign-in.ts";
import { engineClient } from "./engine.ts";
import type { OnboardingProgress } from "./onboarding-flow.ts";

const FactValuesSchema = z.partialRecord(z.enum(FACT_KEYS), z.string());

export const OnboardingProgressSchema = z.object({
  signedIn: z.boolean(),
  resumeUploaded: z.boolean(),
  gapsDone: z.boolean(),
  preferencesSaved: z.boolean(),
  started: z.boolean(),
});

/** What the resume reader returns: the facts it found and the numbered resume lines cover letters cite. */
export const ResumeReviewSchema = z.object({
  facts: FactValuesSchema,
  lines: z.array(z.string().min(1)),
});

export type ResumeReview = z.infer<typeof ResumeReviewSchema>;

export const PlaceSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  kind: z.enum(["country", "region", "city"]),
});

export type Place = z.infer<typeof PlaceSchema>;

export const PlacesSchema = z.object({ places: z.array(PlaceSchema) });

export const MatchCountSchema = z.object({
  count: z.number().int().nonnegative(),
});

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
        "/api/v1/onboarding",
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
 * @returns The confirmed facts the engine holds.
 */
export function useFacts() {
  return useQuery({
    queryKey: factsKey,
    queryFn: async () =>
      engineClient().request(
        "GET",
        "/api/v1/facts",
        z.object({ facts: FactValuesSchema }),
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
        "/api/v1/facts",
        z.object({ facts: FactValuesSchema }),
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
    mutationFn: async (pdfBase64: string) =>
      engineClient().request("POST", "/api/v1/resume", ResumeReviewSchema, {
        body: { pdfBase64 },
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: progressKey });
    },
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
        `/api/v1/places?q=${encodeURIComponent(trimmed)}`,
        PlacesSchema,
      ),
  });
}

/**
 * @param profile The search profile as the user has it so far, or null while the draft is incomplete.
 * @returns The number of open jobs that match it right now (the live count on the Preferences step).
 */
export function useMatchCount(profile: SearchProfile | null) {
  return useQuery({
    queryKey: ["matches", "count", profile],
    enabled: profile !== null,
    queryFn: async () =>
      engineClient().request(
        "POST",
        "/api/v1/matches/count",
        MatchCountSchema,
        {
          body: { profile },
        },
      ),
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
        "/api/v1/onboarding/start",
        z.object({ ok: z.literal(true) }),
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
      started: false,
    }
  );
}
