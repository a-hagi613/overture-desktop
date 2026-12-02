/**
 * The Tracker's lanes and card pills (Overture `src/web/lib/tracker-lanes.ts`, `0f52307d`), mapped onto the desktop's
 * application states (`docs/SPEC.md` §6).
 *
 * Queue holds what is not yet sent, plus Needs you cards. Applied holds what was sent. Closed (rejected or closed)
 * sits behind the "Show closed" toggle. Overture's Interviews lane is not here: the engine has no screening,
 * interviewing or offer state, so there is nothing to put in it.
 */

import type {
  ApplicationState,
  ApplicationSummary,
  NeedsYouReason,
} from "@overture/shared";

import { trackerCopy } from "./tracker-copy.ts";

export type TrackerLaneKey = "queue" | "applied" | "closed";

export interface TrackerLane {
  dotClass: string;
  key: TrackerLaneKey;
  label: string;
}

export const TRACKER_LANES: readonly TrackerLane[] = [
  { dotClass: "bg-foreground", key: "queue", label: trackerCopy.lanes.queue },
  { dotClass: "bg-signal", key: "applied", label: trackerCopy.lanes.applied },
  {
    dotClass: "bg-muted-foreground/40",
    key: "closed",
    label: trackerCopy.lanes.closed,
  },
];

export interface CardPill {
  label: string;
  variant: "ok" | "outline" | "secondary" | "signal" | "need";
}

/** Reasons that mean the employer wants an account before the form, so the card waits for one. */
const ACCOUNT_REASONS: ReadonlySet<NeedsYouReason> = new Set([
  "account_exists",
  "login_failed",
]);

/**
 * The lane a state belongs to.
 * @param state An application state.
 * @returns The lane key, or null for states the board does not show (discovered, prepping).
 */
export function laneForState(state: ApplicationState): TrackerLaneKey | null {
  switch (state) {
    case "ready":
    case "approved":
    case "queued":
    case "filling":
    case "verifying":
    case "submitting":
    case "needs_you":
    case "maybe_submitted": {
      return "queue";
    }

    case "submitted":
    case "confirmed": {
      return "applied";
    }

    case "rejected":
    case "closed": {
      return "closed";
    }

    default: {
      return null;
    }
  }
}

/**
 * The lane an application belongs to.
 * @param application The application summary.
 * @returns The lane key, or null when the board does not show it.
 */
export function laneForApplication(
  application: Pick<ApplicationSummary, "state">,
): TrackerLaneKey | null {
  return laneForState(application.state);
}

/**
 * The status pill Overture shows on a card.
 * @param application The application summary.
 * @returns The pill's label and colour variant.
 */
export function cardPillFor(
  application: Pick<ApplicationSummary, "state" | "needsYouReason">,
): CardPill {
  switch (application.state) {
    case "ready": {
      return { label: trackerCopy.pills.ready, variant: "ok" };
    }

    case "approved":
    case "queued": {
      return { label: trackerCopy.pills.queued, variant: "outline" };
    }

    case "filling":
    case "verifying":
    case "submitting": {
      return { label: trackerCopy.pills.sending, variant: "signal" };
    }

    case "needs_you": {
      const waiting =
        application.needsYouReason !== null &&
        ACCOUNT_REASONS.has(application.needsYouReason);

      return waiting
        ? { label: trackerCopy.pills.waitingForAccount, variant: "need" }
        : { label: trackerCopy.pills.needsYou, variant: "need" };
    }

    case "maybe_submitted": {
      return { label: trackerCopy.pills.checking, variant: "signal" };
    }

    case "submitted":
    case "confirmed": {
      return { label: trackerCopy.pills.applied, variant: "secondary" };
    }

    default: {
      return { label: trackerCopy.pills.closed, variant: "outline" };
    }
  }
}

/**
 * Splits applications into lanes, keeping the input order inside each lane.
 * @param items Application summaries, in the engine's order.
 * @returns One array per lane; states the board does not show are dropped.
 */
export function groupApplicationsByLane<T extends ApplicationSummary>(
  items: readonly T[],
): Record<TrackerLaneKey, T[]> {
  const groups: Record<TrackerLaneKey, T[]> = {
    applied: [],
    closed: [],
    queue: [],
  };

  for (const item of items) {
    const lane = laneForApplication(item);

    if (lane !== null) {
      groups[lane].push(item);
    }
  }

  return groups;
}

/**
 * Whole days since an ISO timestamp, the card's age label.
 * @param iso The timestamp.
 * @param now The current time in milliseconds.
 * @returns Days, never negative.
 */
export function ageDaysSince(iso: string, now: number): number {
  return Math.max(0, Math.floor((now - Date.parse(iso)) / 86_400_000));
}
