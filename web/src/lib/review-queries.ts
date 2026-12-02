/**
 * TanStack Query hooks for the review, board, detail, Needs you and Health screens (`docs/SPEC.md` §9, §15).
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { EngineApiError } from "./engine-client.ts";
import {
  approveApplication,
  cardAnswersHash,
  createDiagnostics,
  editAnswers,
  getApplication,
  getHealth,
  listApplications,
  rejectApplication,
  resolveNeedsYou,
} from "./p7-api.ts";
import type { ReviewDetail } from "./p7-api.ts";

export const applicationKeys = {
  all: ["applications"] as const,
  list: (state?: string) => ["applications", "list", state ?? "all"] as const,
  detail: (id: string) => ["applications", "detail", id] as const,
};

/**
 * The cards waiting for review, in the engine's order.
 * @returns The ready applications.
 */
export function useReadyQueue() {
  return useQuery({
    queryKey: applicationKeys.list("ready"),
    queryFn: async () => listApplications("ready"),
  });
}

/**
 * Every application, for the board.
 * @returns All applications.
 */
export function useAllApplications() {
  return useQuery({
    queryKey: applicationKeys.list(),
    queryFn: async () => listApplications(),
  });
}

/**
 * One application's full detail.
 * @param id The application id, or undefined while none is selected.
 * @returns The detail query.
 */
export function useApplicationDetail(id: string | undefined) {
  return useQuery({
    queryKey: applicationKeys.detail(id ?? ""),
    queryFn: async () => getApplication(id ?? ""),
    enabled: id !== undefined,
  });
}

/**
 * Refreshes every screen that shows an application after a change.
 * @returns A function that invalidates the affected queries.
 */
export function useRefreshApplications() {
  const client = useQueryClient();

  return () => {
    void client.invalidateQueries({ queryKey: applicationKeys.all });
  };
}

/**
 * Approves a card. The hash is computed from the detail the user is looking at, never from a fresh fetch, so a
 * change made elsewhere is refused rather than approved blind (§6, §9).
 * @returns The approve mutation.
 */
export function useApprove() {
  const refresh = useRefreshApplications();

  return useMutation({
    mutationFn: async (detail: ReviewDetail) =>
      approveApplication(detail.id, cardAnswersHash(detail)),
    onSettled: () => {
      refresh();
    },
  });
}

/**
 * Rejects a card.
 * @returns The reject mutation.
 */
export function useReject() {
  const refresh = useRefreshApplications();

  return useMutation({
    mutationFn: async (input: { id: string; reason: string }) =>
      rejectApplication(input.id, input.reason),
    onSettled: () => {
      refresh();
    },
  });
}

/**
 * Saves edited answers, and optionally remembers them in the question bank (§8).
 * @returns The edit mutation.
 */
export function useEditAnswers() {
  const refresh = useRefreshApplications();

  return useMutation({
    mutationFn: async (input: {
      id: string;
      edits: readonly { fieldId: string; value: string; remember: boolean }[];
    }) => editAnswers(input.id, input.edits),
    onSettled: () => {
      refresh();
    },
  });
}

/**
 * Resolves a needs_you application.
 * @returns The resolve mutation.
 */
export function useResolveNeedsYou() {
  const refresh = useRefreshApplications();

  return useMutation({
    mutationFn: async (input: {
      id: string;
      resolution: "resumed" | "rejected" | "closed";
      value?: string;
    }) => resolveNeedsYou(input.id, input.resolution, input.value),
    onSettled: () => {
      refresh();
    },
  });
}

/**
 * @returns The engine health snapshot, refreshed every 15 seconds.
 */
export function useHealth() {
  return useQuery({
    queryKey: ["health"],
    queryFn: async () => getHealth(),
    refetchInterval: 15_000,
  });
}

/**
 * Builds a redacted diagnostics bundle (§16). Screenshots and traces stay out unless the user ticks them.
 * @returns The diagnostics mutation.
 */
export function useDiagnostics() {
  return useMutation({
    mutationFn: async () =>
      createDiagnostics({ includeScreenshots: false, includeTrace: false }),
  });
}

/**
 * @param error Anything a mutation threw.
 * @returns True when the engine refused the approve because the answers changed (HTTP 409).
 */
export function isStaleApproval(error: Error): boolean {
  return error instanceof EngineApiError && error.status === 409;
}
