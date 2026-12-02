/**
 * What the phone's Today screen shows (`docs/SPEC.md` §13). A pure mapping from a relay outcome to a view, so every
 * state the screen can be in is tested without a browser. Offline is never shown as zero; an unreadable answer is never
 * shown as a guessed count.
 */

import { TodaySummarySchema } from "@overture/shared/api";
import { z } from "zod";

import type { RequestOutcome } from "./relay-client.ts";

/** The part of the today answer the phone shows. */
const TodayBodySchema = z.object({ summary: TodaySummarySchema });

/** The counts the Today screen shows, read-only. */
export interface TodayCounts {
  ready: number;
  needsYou: number;
  submittedToday: number;
  confirmedToday: number;
}

/** Every state the Today screen can be in. */
export type TodayView =
  | { kind: "ready"; counts: TodayCounts }
  | { kind: "offline"; lastSeen: string | null }
  | { kind: "unpaired" }
  | { kind: "error" };

/**
 * Maps a relay outcome to the Today view.
 * @param outcome What the relay returned for `GET /api/v1/today`.
 * @param lastSeen The last time the desktop answered, as an ISO string, or null when it never has.
 * @returns The view to show.
 */
export function todayViewFrom(
  outcome: RequestOutcome,
  lastSeen: string | null,
): TodayView {
  if (outcome.kind === "unpaired") {
    return { kind: "unpaired" };
  }

  if (outcome.kind === "offline") {
    return { kind: "offline", lastSeen };
  }

  if (outcome.status !== 200) {
    return { kind: "error" };
  }

  const parsed = parseBody(outcome.body);

  if (parsed === null) {
    return { kind: "error" };
  }

  return {
    kind: "ready",
    counts: {
      ready: parsed.summary.ready,
      needsYou: parsed.summary.needsYou,
      submittedToday: parsed.summary.submittedToday,
      confirmedToday: parsed.summary.confirmedToday,
    },
  };
}

/**
 * Parses the answer body against the summary shape.
 * @param body The body text the desktop sent.
 * @returns The parsed body, or null when it does not match.
 */
function parseBody(body: string): z.infer<typeof TodayBodySchema> | null {
  try {
    const parsed = TodayBodySchema.safeParse(JSON.parse(body));

    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
