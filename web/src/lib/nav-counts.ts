/**
 * The live counts the Applications group badges show (`docs/SPEC.md` §9). They come from the same application list
 * the Board reads, so a card approved on one screen moves its count on the others.
 */

import { useMemo } from "react";

import { useAllApplications } from "./review-queries.ts";
import { applicationCounts } from "./nav-model.ts";
import type { NavCounts } from "./nav-model.ts";

/**
 * @returns The Ready and Needs you counts, zero while the list loads.
 */
export function useNavCounts(): NavCounts {
  const applications = useAllApplications();
  const list = applications.data;

  return useMemo(() => applicationCounts(list ?? []), [list]);
}

/**
 * Overture's badge colours for a count: Ready uses the ok tint, Needs you the need tint, and anything else muted.
 * @param key The destination the count belongs to.
 * @returns The Tailwind classes for the badge.
 */
export function navBadgeClass(key: "ready" | "needs-you"): string {
  return key === "needs-you" ? "bg-need-soft text-need" : "bg-ok-soft text-ok";
}
