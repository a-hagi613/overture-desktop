import { describePlaceIds } from "@overture/shared";
import type {
  FactValues,
  PlaceSuggestion,
  SearchProfile,
} from "@overture/shared";

import type { Place } from "./onboarding-api.ts";
import type { PreferenceDraft } from "./search-profile-draft.ts";

export type WorkMode = PreferenceDraft["workModes"][number];

/** What the Preferences pickers hold while the user edits them. */
export interface PreferencesValues {
  roles: string[];
  places: Place[];
  workModes: WorkMode[];
  excludedEmployers: string[];
  currentEmployer: string;
}

export const EMPTY_PREFERENCES: PreferencesValues = {
  roles: [],
  places: [],
  workModes: [],
  excludedEmployers: [],
  currentEmployer: "",
};

/**
 * The picker kinds a saved place id can read as. Remote scopes and metros are not part of the picker's three
 * kinds, so they fall back to the closest one it can display.
 */
const PICKER_KIND: Readonly<Record<PlaceSuggestion["kind"], Place["kind"]>> = {
  city: "city",
  country: "country",
  metro: "city",
  region: "region",
  remote_continent: "region",
  remote_country: "country",
  remote_worldwide: "country",
};

/**
 * Turns one saved place id into the picker's display record, by its readable name rather than the raw id.
 * @param suggestion The saved place, described by the shared place catalog.
 * @returns The picker's place.
 */
function placeFromSuggestion(suggestion: PlaceSuggestion): Place {
  return {
    id: suggestion.id,
    kind: PICKER_KIND[suggestion.kind],
    name: suggestion.label,
  };
}

/**
 * Starts the pickers from what the resume reader already found. The current employer is the one fact the form
 * must not ask again: it is always excluded from the search (`docs/SPEC.md` §7.0).
 * @param facts The confirmed facts the engine holds.
 * @returns The starting values.
 */
export function preferencesFromFacts(facts: FactValues): PreferencesValues {
  return {
    ...EMPTY_PREFERENCES,
    currentEmployer: (facts.current_employer ?? "").trim(),
  };
}

/**
 * Starts Settings → Preferences from the saved profile (`docs/SPEC.md` §7.0). Saved place ids are ids, so they
 * are described back into the names the person picked instead of showing the raw id after a reload.
 * @param profile The saved search profile.
 * @returns The starting values.
 */
export function preferencesFromProfile(
  profile: SearchProfile,
): PreferencesValues {
  return {
    currentEmployer: "",
    excludedEmployers: [...profile.excludedEmployers],
    places: describePlaceIds(profile.places).map((suggestion) =>
      placeFromSuggestion(suggestion),
    ),
    roles: [...profile.titles],
    workModes: [...profile.workModes],
  };
}
