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
