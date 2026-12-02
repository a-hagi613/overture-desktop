/**
 * The Account Settings groups (`docs/SPEC.md` §7.0), named and ordered by Overture's own groups. Each group is its own
 * route under `/profile/account`, so no page scrolls forever and every group can be linked to and reloaded.
 */

import { copy } from "../../lib/copy.ts";

export interface AccountTab {
  /** The route segment under `/profile/account`. */
  readonly slug: string;
  /** The group's visible label. */
  readonly label: string;
}

/** The groups in the order the segmented control shows them. */
export const ACCOUNT_TABS: readonly AccountTab[] = [
  { slug: "mail", label: copy.settings.tabMailApplications },
  { slug: "preferences", label: copy.settings.tabPreferencesFeeds },
  { slug: "security", label: copy.settings.tabSecuritySessions },
];

/** The group `/profile/account` opens. */
export const ACCOUNT_DEFAULT_TAB = "mail";

/**
 * @param slug A group's route segment.
 * @returns The absolute path of that group.
 */
export function accountTabPath(slug: string): string {
  return `/profile/account/${slug}`;
}
