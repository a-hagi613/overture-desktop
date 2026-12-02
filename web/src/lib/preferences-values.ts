import type { FactValues } from "@overture/shared";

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
