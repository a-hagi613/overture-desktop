/**
 * The Greenhouse board and embed URLs (`docs/SPEC.md` §7.3).
 *
 * Ported from Overture `0f52307d:src/server/pipeline/greenhouse-board-url.ts`: the hosted form is served from
 * `job-boards[.eu].greenhouse.io/embed/job_app?for=<board>&token=<job>`, and the embed URL is what the driver
 * opens so the board's own page shell never wraps the form.
 */

/** Greenhouse splits its boards between a US and an EU host; the posting carries which one. */
export type GreenhouseBoardRegion = "us" | "eu";

export const GREENHOUSE_BOARD_ORIGINS = {
  eu: "https://job-boards.eu.greenhouse.io",
  us: "https://job-boards.greenhouse.io",
} as const satisfies Record<GreenhouseBoardRegion, string>;

/**
 * Builds the hosted application form URL for one posting.
 *
 * @param input The board token, posting id, region and an optional origin override for tests.
 * @returns The absolute embed URL.
 */
export function greenhouseBoardUrl(input: {
  boardToken: string;
  atsJobId: string;
  region: GreenhouseBoardRegion;
  origin: string | undefined;
}) {
  const origin = input.origin ?? GREENHOUSE_BOARD_ORIGINS[input.region];

  const query = new URLSearchParams({
    for: input.boardToken,
    token: input.atsJobId,
  });

  return `${origin}/embed/job_app?${query.toString()}`;
}
