/**
 * Engine calls for the Matches screen and the Home "New matches" panel (`GET /api/v1/matches`, `docs/SPEC.md` §9).
 * Every answer is checked against the shared `MatchesResponseSchema`. The engine sorts by score by default, so the
 * screen asks for no sort; cursor paging keeps the same order on every page.
 */

import { useQuery } from "@tanstack/react-query";
import { MatchesResponseSchema } from "@overture/shared";
import type { MatchBand, MatchesResponse } from "@overture/shared";

import { copy } from "./copy.ts";
import { engineClient } from "./engine.ts";

/** One page request: how many rows, and the cursor the engine returned for it (null for the first page). */
export interface MatchesPageRequest {
  limit: number;
  cursor: string | null;
}

export const matchesKeys = {
  all: ["matches"] as const,
  page: (request: MatchesPageRequest) =>
    ["matches", request.limit, request.cursor ?? null] as const,
};

/**
 * One page of the Matches list, best score first.
 * @param request The page size and cursor.
 * @returns The page answer.
 */
export async function getMatches(
  request: MatchesPageRequest,
): Promise<MatchesResponse> {
  const params = new URLSearchParams({ limit: String(request.limit) });

  if (request.cursor !== null) {
    params.set("cursor", request.cursor);
  }

  return engineClient().request(
    "GET",
    `/api/v1/matches?${params.toString()}`,
    MatchesResponseSchema,
  );
}

/**
 * The Matches query for one page.
 * @param request The page size and cursor.
 * @returns The matches query.
 */
export function useMatches(request: MatchesPageRequest) {
  return useQuery({
    queryKey: matchesKeys.page(request),
    queryFn: async () => getMatches(request),
  });
}

/**
 * @param score The stored score, or null while the card is unscored.
 * @returns The score's badge text, or "Scoring…" while it is unscored.
 */
export function scoreLabelOf(score: number | null) {
  return score === null
    ? copy.matches.scoring
    : copy.matches.matchPercent(score);
}

/**
 * @param band The fit band, or null below the Possible threshold.
 * @returns The band's words, or null when there is no band.
 */
export function bandLabelOf(band: MatchBand | null) {
  return band === null ? null : copy.matches.band[band];
}
