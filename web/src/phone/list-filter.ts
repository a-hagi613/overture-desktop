import type { ApplicationState, ApplicationSummary } from "@overture/shared";

/**
 * The three read-only lists the phone has (`docs/SPEC.md` §13). They follow the board's grouping (§9): a confirmed
 * application is still a submitted one, and a `maybe_submitted` application is something the person needs to see in
 * Needs you rather than one that silently disappears.
 */

/** One of the phone's lists. */
export type PhoneList = "ready" | "needs_you" | "submitted";

/** The application states each list shows. */
const STATES_FOR_LIST: Record<PhoneList, readonly ApplicationState[]> = {
  ready: ["ready"],
  needs_you: ["needs_you", "maybe_submitted"],
  submitted: ["submitted", "confirmed"],
};

/**
 * The applications one phone list shows, in the order the screen reads them.
 * @param items Every application summary the desktop sent.
 * @param list The list being shown.
 * @returns A new array: ready is by score, the other lists newest first.
 */
export function applicationsForList(
  items: readonly ApplicationSummary[],
  list: PhoneList,
): ApplicationSummary[] {
  const states = new Set(STATES_FOR_LIST[list]);

  return items
    .filter((item) => states.has(item.state))
    .toSorted((left, right) => {
      if (list === "ready") {
        const byScore = (right.score ?? -Infinity) - (left.score ?? -Infinity);

        if (byScore !== 0) {
          return byScore;
        }
      }

      return right.stateChangedAt.localeCompare(left.stateChangedAt);
    });
}
