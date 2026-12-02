/**
 * Workspace search over the engine's application list (`docs/SPEC.md` §9).
 *
 * The engine has no search route and no mail, calendar or open-review feed, so cards are matched locally by company,
 * title or place and the other groups are honestly empty. Nothing is requested from an external service.
 */

import { useQuery } from "@tanstack/react-query";
import { z } from "zod";

import { ApplicationSummarySchema } from "@overture/shared";

import type { EngineClient } from "./engine-client.ts";
import { stageForState, statusForState } from "./board-api.ts";
import { engineClient } from "./engine.ts";

const RESULT_LIMIT = 6;

export const APPLICATION_SEARCH_STATUSES = [
  "preparing",
  "needs_review",
  "ready",
  "approved",
  "sending",
  "confirming",
  "sent",
  "failed",
  "skipped",
  "withdrawn",
] as const;

export const workspaceSearchResponse = z.object({
  applications: z.array(
    z.object({
      company: z.string(),
      id: z.string(),
      location: z.string().nullable(),
      score: z.number().nullable(),
      stage: z
        .enum([
          "queued",
          "ready",
          "applied",
          "screening",
          "interviewing",
          "offer",
          "closed",
        ])
        .nullable(),
      status: z.enum(APPLICATION_SEARCH_STATUSES),
      title: z.string(),
    }),
  ),
  emails: z.array(
    z.object({
      company: z.string().nullable(),
      id: z.string(),
      receivedAt: z.number().int(),
      snippet: z.string(),
      subject: z.string(),
      threadId: z.string(),
    }),
  ),
  interviews: z.array(
    z.object({
      applicationId: z.string(),
      company: z.string(),
      endsAt: z.number().int().nullable(),
      id: z.string(),

      location: z.string().nullable(),
      startsAt: z.number().int(),
      summary: z.string(),
      title: z.string(),
    }),
  ),
  query: z.string(),
  reviews: z.array(
    z.object({
      category: z.enum([
        "availability",
        "experience",
        "work_authorization",
        "links",
        "languages",
        "identity",
        "eeo",
        "other",
      ]),
      id: z.string(),
      prompt: z.string(),
      unlockedCount: z.number().int().nonnegative(),
    }),
  ),
});

export type WorkspaceSearchResponse = z.infer<typeof workspaceSearchResponse>;

const EMPTY_RESULT: WorkspaceSearchResponse = {
  applications: [],
  emails: [],
  interviews: [],
  query: "",
  reviews: [],
};

/**
 * @param summary One engine application summary.
 * @returns The search result row.
 */
function applicationResultOf(
  summary: z.infer<typeof ApplicationSummarySchema>,
): WorkspaceSearchResponse["applications"][number] {
  const status = statusForState(summary.state);

  const allowedStatus =
    APPLICATION_SEARCH_STATUSES.find((candidate) => candidate === status) ??
    "preparing";

  return {
    company: summary.company,
    id: summary.id,
    location: summary.place,
    score: summary.score,
    stage: stageForState(summary.state),
    status: allowedStatus,
    title: summary.title,
  };
}

/**
 * @param query What the person typed.
 * @param client The engine client, injectable for tests.
 * @returns The matching cards, at most six, and empty mail, interview and review groups.
 */
export async function fetchWorkspaceSearch(
  query: string,
  client: EngineClient = engineClient(),
): Promise<WorkspaceSearchResponse> {
  const trimmed = query.trim();

  if (trimmed === "") {
    return EMPTY_RESULT;
  }

  const summaries = await client.request(
    "GET",
    "/api/v1/applications",
    z.array(ApplicationSummarySchema),
  );

  const needle = trimmed.toLowerCase();

  const applications = summaries
    .filter((summary) =>
      [summary.company, summary.title, summary.place ?? ""].some((value) =>
        value.toLowerCase().includes(needle),
      ),
    )
    .slice(0, RESULT_LIMIT)
    .map((summary) => applicationResultOf(summary));

  return workspaceSearchResponse.parse({
    ...EMPTY_RESULT,
    applications,
    query: trimmed,
  });
}

/**
 * @param query The current text.
 * @param enabled Whether the search dialog is open.
 * @returns The search query.
 */
export function useWorkspaceSearch(query: string, enabled: boolean) {
  const trimmed = query.trim();

  return useQuery({
    enabled: enabled && trimmed.length > 0,
    queryFn: async () => fetchWorkspaceSearch(trimmed),
    queryKey: ["workspace-search", trimmed],
    staleTime: 15_000,
  });
}
