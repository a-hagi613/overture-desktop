/**
 * Engine call for the Home screen (`GET /api/v1/dashboard`, `docs/SPEC.md` §9). The answer is checked against the
 * shared `DashboardResponseSchema` before the screen sees it. Overture's Home fields the desktop does not store
 * (replies, interviews, plan quota, inbox, check-ins) are not requested and not shown.
 */

import { useQuery } from "@tanstack/react-query";
import { DashboardResponseSchema } from "@overture/shared";
import type { DashboardResponse } from "@overture/shared";

import { engineClient } from "./engine.ts";

export const homeKeys = {
  dashboard: ["home", "dashboard"] as const,
};

/**
 * The Home dashboard: setup, sending state, today's counts and the three chart ranges.
 * @returns The dashboard answer.
 */
export async function getDashboard(): Promise<DashboardResponse> {
  return engineClient().request(
    "GET",
    "/api/v1/dashboard",
    DashboardResponseSchema,
  );
}

/**
 * The Home query: one fetch on mount, refetched when the window regains focus.
 * @returns The dashboard query.
 */
export function useDashboard() {
  return useQuery({
    queryKey: homeKeys.dashboard,
    queryFn: getDashboard,
  });
}
