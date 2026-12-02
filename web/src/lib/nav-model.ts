/**
 * The desktop sidebar's destinations (`docs/SPEC.md` §9). Overture decides the order, the grouping and the look;
 * the desktop's screens decide where each item points. Matches, Inbox and Calendar have no desktop screen, so they
 * are not listed, and Onboarding is never a destination once it is done.
 */

import { copy } from "./copy.ts";

/** One sidebar destination. `to` may carry a Settings section as a hash. */
export interface NavDestination {
  key: string;
  label: string;
  to: string;
}

/** Home, the row above the Applications group (Overture's Home). */
export const NAV_HOME: NavDestination = {
  key: "home",
  label: copy.nav.home,
  to: "/home",
};

/**
 * The Applications group, in Overture's order: Tracker → Board, Ready → Review, Review → Needs you, then Matches.
 */
export const NAV_APPLICATIONS: readonly NavDestination[] = [
  { key: "board", label: copy.nav.board, to: "/board" },
  { key: "review", label: copy.nav.review, to: "/review" },
  { key: "needs-you", label: copy.nav.needsYou, to: "/needs-you" },
  { key: "matches", label: copy.nav.matches, to: "/matches" },
];

/**
 * The Profile group, in Overture's order. Each item opens its Settings section until the Settings sub-pages land.
 */
export const NAV_PROFILE: readonly NavDestination[] = [
  {
    key: "resume",
    label: copy.nav.profileMenu.resume,
    to: "/settings#settings-details",
  },
  {
    key: "preferences",
    label: copy.nav.profileMenu.preferences,
    to: "/settings#settings-preferences",
  },
  {
    key: "details",
    label: copy.nav.profileMenu.details,
    to: "/settings#settings-bank",
  },
];

/** Desktop-only screens that live in the account menu, above Sign out. */
export const NAV_ACCOUNT_EXTRAS: readonly NavDestination[] = [
  { key: "health", label: copy.nav.health, to: "/health" },
];

/** Settings, reached from Account settings and the narrow-window tab bar. */
export const NAV_SETTINGS: NavDestination = {
  key: "settings",
  label: copy.nav.settings,
  to: "/settings",
};

/**
 * The narrow-window tab bar: Overture's tabs minus the screens the desktop does not have yet. Health and Settings stay
 * reachable through the avatar.
 */
export const NAV_TABS: readonly NavDestination[] = [
  NAV_HOME,
  { key: "board", label: copy.nav.board, to: "/board" },
  { key: "review", label: copy.nav.review, to: "/review" },
  { key: "needs-you", label: copy.nav.needsYou, to: "/needs-you" },
];

/** The counts the Applications group badges show. */
export interface NavCounts {
  ready: number;
  needsYou: number;
}

/**
 * @param applications Every application the engine lists, with its state.
 * @returns The Ready and Needs you counts.
 */
export function applicationCounts(
  applications: readonly { state: string }[],
): NavCounts {
  let ready = 0;
  let needsYou = 0;

  for (const application of applications) {
    if (application.state === "ready") {
      ready += 1;
    } else if (application.state === "needs_you") {
      needsYou += 1;
    }
  }

  return { ready, needsYou };
}

/**
 * @param to A destination, with an optional Settings hash.
 * @param pathname The current path.
 * @param hash The current hash, with its `#`.
 * @returns Whether the destination is the page on screen. A destination with a hash needs the same hash.
 */
export function isNavActive(
  to: string,
  pathname: string,
  hash: string,
): boolean {
  const [path, anchor] = to.split("#");

  if (path !== pathname) {
    return false;
  }

  if (anchor === undefined) {
    return true;
  }

  return hash === `#${anchor}`;
}

/**
 * @param pathname The current path.
 * @param hash The current hash, with its `#`.
 * @returns The name of the page on screen, for the narrow window's top bar.
 */
export function navTitleForPath(pathname: string, hash: string): string {
  const match = [
    NAV_HOME,
    ...NAV_APPLICATIONS,
    ...NAV_PROFILE,
    ...NAV_ACCOUNT_EXTRAS,
    NAV_SETTINGS,
  ].find((destination) => isNavActive(destination.to, pathname, hash));

  return match?.label ?? copy.nav.brandName;
}
