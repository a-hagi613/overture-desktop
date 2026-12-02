/**
 * What the search dialog finds (Overture's workspace search, limited to the desktop): the sidebar destinations, and
 * application cards by company or title. Both read lists the app already has; nothing is searched on the engine.
 */

import {
  NAV_ACCOUNT_EXTRAS,
  NAV_APPLICATIONS,
  NAV_PROFILE,
  NAV_SETTINGS,
} from "./nav-model.ts";
import type { NavDestination } from "./nav-model.ts";

/** The most cards the dialog lists at once. */
export const SEARCH_CARD_LIMIT = 20;

/** The fields search needs from an application. */
export interface SearchCard {
  id: string;
  company: string;
  title: string;
  state: string;
}

/**
 * Every destination the sidebar shows, each once.
 * @returns The destinations in sidebar order.
 */
export function allDestinations(): NavDestination[] {
  const seen = new Set<string>();
  const all: NavDestination[] = [];

  for (const destination of [
    ...NAV_APPLICATIONS,
    ...NAV_PROFILE,
    ...NAV_ACCOUNT_EXTRAS,
    NAV_SETTINGS,
  ]) {
    if (!seen.has(destination.to)) {
      seen.add(destination.to);
      all.push(destination);
    }
  }

  return all;
}

/**
 * @param query What the person typed.
 * @returns The destinations whose name contains the query, ignoring case; none for a blank query.
 */
export function matchDestinations(query: string): NavDestination[] {
  const needle = query.trim().toLowerCase();

  if (needle === "") {
    return [];
  }

  return allDestinations().filter((destination) =>
    destination.label.toLowerCase().includes(needle),
  );
}

/**
 * @param query What the person typed.
 * @param cards The applications to search.
 * @returns The cards whose company or title contains the query, ignoring case, at most `SEARCH_CARD_LIMIT`.
 */
export function matchCards<T extends SearchCard>(
  query: string,
  cards: readonly T[],
): T[] {
  const needle = query.trim().toLowerCase();

  if (needle === "") {
    return [];
  }

  return cards
    .filter(
      (card) =>
        card.company.toLowerCase().includes(needle) ||
        card.title.toLowerCase().includes(needle),
    )
    .slice(0, SEARCH_CARD_LIMIT);
}
