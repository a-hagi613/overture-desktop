/**
 * Engine-backed Matches adapter (`GET /api/v1/matches`, `docs/SPEC.md` §9).
 *
 * The engine returns cursor pages, so Overture's numbered pager is served by walking the cursors up to the requested
 * page. Rows carry no reason sentences and no apply route; reasons are honestly empty and Apply reports that the
 * engine cannot start an application from a match.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router";
import { z } from "zod";

import { MatchesResponseSchema } from "@overture/shared";
import type { MatchBand } from "@overture/shared";

import type { EngineClient } from "./engine-client.ts";
import { engineClient } from "./engine.ts";

const matchBandSchema = z.enum(["strong", "good", "possible"]);

const matchesRowSchema = z.object({
  applicationId: z.string().nullable(),
  band: matchBandSchema.nullable(),
  company: z.string(),
  id: z.string(),
  location: z.string().nullable(),
  postedAt: z.number().nullable(),
  reasons: z.array(z.string()),
  score: z.number().nullable(),
  title: z.string(),
});

const matchesResponseSchema = z.object({
  items: z.array(matchesRowSchema),
  page: z.number(),
  pageSize: z.number(),
  total: z.number(),
  totalPages: z.number(),
});

const appliedSchema = z.object({
  applicationId: z.string(),
  created: z.boolean(),
});

export type MatchesResponse = z.infer<typeof matchesResponseSchema>;

export type MatchRow = z.infer<typeof matchesRowSchema>;

const PAGE_SIZE = 25;

/**
 * @param row One engine match row.
 * @returns The row the copied Matches table renders.
 */
export function matchRowOf(
  row: z.infer<typeof MatchesResponseSchema>["items"][number],
): MatchRow {
  return {
    applicationId: row.applicationId,
    band: row.band,
    company: row.company,
    id: row.id,
    location: row.location,
    postedAt: row.postedAt === null ? null : Date.parse(row.postedAt),
    reasons: [],
    score: row.score,
    title: row.title,
  };
}

/**
 * Fetches one cursor page, then the next until the requested page is reached.
 * @param client The engine client.
 * @param cursor The cursor for this page, or null for the first.
 * @param wanted The page the screen asked for.
 * @param current The page this request returns.
 * @returns The requested page and its response.
 */
async function pageAt(
  client: EngineClient,
  cursor: string | null,
  wanted: number,
  current: number,
): Promise<{ answer: z.infer<typeof MatchesResponseSchema>; page: number }> {
  const query =
    cursor === null
      ? `?limit=${String(PAGE_SIZE)}`
      : `?limit=${String(PAGE_SIZE)}&cursor=${encodeURIComponent(cursor)}`;

  const answer = await client.request(
    "GET",
    `/api/v1/matches${query}`,
    MatchesResponseSchema,
  );

  if (current >= wanted || answer.nextCursor === null) {
    return { answer, page: current };
  }

  return pageAt(client, answer.nextCursor, wanted, current + 1);
}

/**
 * Loads the requested page by walking the engine's cursors from the first one.
 * @param page The requested page, from 1.
 * @param client The engine client, injectable for tests.
 * @returns The page in Overture's numbered shape.
 */
export async function loadMatches(
  page: number,
  client: EngineClient = engineClient(),
): Promise<MatchesResponse> {
  const wanted = Math.max(1, Math.trunc(page));
  const { answer, page: current } = await pageAt(client, null, wanted, 1);

  return matchesResponseSchema.parse({
    items: answer.items.map(matchRowOf),
    page: current,
    pageSize: PAGE_SIZE,
    total: answer.total,
    totalPages: Math.max(1, Math.ceil(answer.total / PAGE_SIZE)),
  });
}

/**
 * @param page The page to show.
 * @returns The Matches query.
 */
export function useMatches(page: number) {
  return useQuery({
    queryFn: async () => loadMatches(page),
    queryKey: ["matches", page],
    retry: 1,
  });
}

/**
 * The engine exposes no route that starts an application from a match. The mutation refuses loudly; nothing is
 * invented and no application is created.
 * @returns The mutation the row's Apply button uses.
 */
export function useApplyToPosting() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  return useMutation({
    mutationFn: async (
      _postingId: string,
    ): Promise<z.infer<typeof appliedSchema>> => {
      await Promise.resolve();

      throw new Error("The engine has no apply route for a match.");
    },
    onSuccess: (applied) => {
      void queryClient.invalidateQueries({ queryKey: ["matches"] });
      void navigate(
        `/tracker?application=${encodeURIComponent(applied.applicationId)}`,
      );
    },
  });
}

/**
 * @param score The stored score, or null while unscored.
 * @returns The badge text.
 */
export function scoreLabelOf(score: number | null) {
  return score === null ? "Scoring…" : `${String(score)}% match`;
}

/**
 * @param band The stored band, or null.
 * @returns The band's words, or null.
 */
export function bandLabelOf(band: MatchBand | null) {
  if (band === null) {
    return null;
  }

  if (band === "strong") {
    return "Strong fit";
  }

  return band === "good" ? "Good fit" : "Possible fit";
}
