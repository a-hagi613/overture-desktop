/**
 * Board columns (`docs/SPEC.md` §9): Ready · Approved/Queued · Submitting · Submitted · Needs you · Rejected/Closed.
 *
 * `maybe_submitted` sits in Needs you because only a confirmation check or the user can resolve it (§6).
 */

import type { ApplicationState } from "@overture/shared";

export const BOARD_COLUMNS = [
  { key: "ready", label: "Ready" },
  { key: "approved", label: "Approved / Queued" },
  { key: "submitting", label: "Submitting" },
  { key: "submitted", label: "Submitted" },
  { key: "needs_you", label: "Needs you" },
  { key: "closed", label: "Rejected / Closed" },
] as const;

export type BoardColumnKey = (typeof BOARD_COLUMNS)[number]["key"];

const COLUMN_BY_STATE: Partial<Record<ApplicationState, BoardColumnKey>> = {
  ready: "ready",
  approved: "approved",
  queued: "approved",
  filling: "submitting",
  verifying: "submitting",
  submitting: "submitting",
  submitted: "submitted",
  confirmed: "submitted",
  needs_you: "needs_you",
  maybe_submitted: "needs_you",
  rejected: "closed",
  closed: "closed",
};

/**
 * The board column a state belongs to.
 * @param state An application state.
 * @returns The column key, or null for states that are not on the board (discovered, prepping).
 */
export function columnForState(state: ApplicationState): BoardColumnKey | null {
  return COLUMN_BY_STATE[state] ?? null;
}

/**
 * Groups applications into board columns, keeping the input order inside each column.
 * @param items Applications with their state.
 * @returns One array per column; states not on the board are dropped.
 */
export function groupByColumn<T extends { state: ApplicationState }>(
  items: readonly T[],
): Record<BoardColumnKey, T[]> {
  const groups: Record<BoardColumnKey, T[]> = {
    ready: [],
    approved: [],
    submitting: [],
    submitted: [],
    needs_you: [],
    closed: [],
  };

  for (const item of items) {
    const column = columnForState(item.state);

    if (column !== null) {
      groups[column].push(item);
    }
  }

  return groups;
}
