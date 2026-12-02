import type { DashboardRangeKey } from "@overture/shared";

import { copy } from "./copy.ts";

/** The three ranges the Home chart switches between, in Overture's order. */
export { DASHBOARD_RANGE_KEYS as HOME_RANGE_KEYS } from "@overture/shared";

export const HOME_RANGE_LABELS: Record<DashboardRangeKey, string> = {
  "7D": copy.home.ranges.d7,
  "30D": copy.home.ranges.d30,
  "90D": copy.home.ranges.d90,
};

/**
 * @param value Any string, such as a segmented control's value.
 * @returns Whether it names one of the three ranges.
 */
export function isHomeRangeKey(value: string): value is DashboardRangeKey {
  return value === "7D" || value === "30D" || value === "90D";
}

/**
 * True when Home has nothing waiting for the person: no Ready card to approve and no card that needs an answer.
 * Overture also counts recent failures and code waits; the desktop does not store those on Home yet.
 * @param today The counts from the dashboard's `today` block.
 * @returns Whether the All caught up state applies.
 */
export function isAllCaughtUp(today: {
  ready: number;
  needsYou: number;
}): boolean {
  return today.ready === 0 && today.needsYou === 0;
}
