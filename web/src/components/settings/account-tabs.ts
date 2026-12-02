/**
 * The Account settings tabs (`docs/SPEC.md` §7.0). Overture keeps these as tabs under Account settings; each tab is
 * its own route under `/profile/account`, so no page scrolls forever and every tab can be linked to and reloaded.
 */

import { copy } from "../../lib/copy.ts";

export interface AccountTab {
  /** The route segment under `/profile/account`. */
  readonly slug: string;
  /** The tab's visible label. */
  readonly label: string;
}

/** The tabs in the order the tab bar shows them. */
export const ACCOUNT_TABS: readonly AccountTab[] = [
  { slug: "limits", label: copy.settings.sectionLimits },
  { slug: "mail", label: copy.settings.sectionMail },
  { slug: "phone", label: copy.settings.sectionPhone },
  { slug: "recovery", label: copy.settings.sectionRecovery },
  { slug: "diagnostics", label: copy.settings.sectionDiagnostics },
];

/** The tab `/profile/account` opens. */
export const ACCOUNT_DEFAULT_TAB = "limits";

/**
 * @param slug A tab's route segment.
 * @returns The absolute path of that Account settings tab.
 */
export function accountTabPath(slug: string): string {
  return `/profile/account/${slug}`;
}
