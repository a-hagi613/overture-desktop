import { SearchProfileSchema } from "@overture/shared";
import type { SearchProfile } from "@overture/shared";

/** What the Preferences pickers hold while the user edits them (`docs/SPEC.md` §7.0). */
export interface PreferenceDraft {
  /** Role names picked from the taxonomy, plus any free title words. */
  titles: readonly string[];
  /** FreeHire place ids: countries, regions and cities. Never typed in by hand. */
  places: readonly string[];
  workModes: readonly ("remote" | "hybrid" | "onsite")[];
  /** Employers the user does not want to hear from. */
  excludedEmployers: readonly string[];
  /** The current employer is always excluded, so it is added here even if not picked. */
  currentEmployer: string | null;
}

export type SearchProfileDraftError = "no_role" | "no_work_mode";

export type SearchProfileBuild =
  | { ok: true; profile: SearchProfile }
  | { ok: false; error: SearchProfileDraftError };

/** How far back a new search looks on its first run. */
const DEFAULT_BACKFILL_DAYS = 7;

/**
 * Trims values, drops blanks and removes duplicates that differ only in case, keeping the first spelling.
 * @param values The raw strings from a picker.
 * @returns The cleaned list in its original order.
 */
function cleanList(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const cleaned: string[] = [];

  for (const value of values) {
    const trimmed = value.trim();
    const key = trimmed.toLowerCase();

    if (trimmed.length > 0 && !seen.has(key)) {
      seen.add(key);
      cleaned.push(trimmed);
    }
  }

  return cleaned;
}

/**
 * Turns the Preferences draft into the one search profile FreeHire is asked.
 * @param draft The pickers' current values.
 * @param id The profile id to store it under.
 * @returns The profile, or the first reason it cannot be searched yet.
 */
export function buildSearchProfile(
  draft: PreferenceDraft,
  id: string,
): SearchProfileBuild {
  const titles = cleanList(draft.titles);

  if (titles.length === 0) {
    return { ok: false, error: "no_role" };
  }

  if (draft.workModes.length === 0) {
    return { ok: false, error: "no_work_mode" };
  }

  const excludedEmployers = cleanList([
    ...draft.excludedEmployers,
    ...(draft.currentEmployer === null ? [] : [draft.currentEmployer]),
  ]);

  const profile = SearchProfileSchema.parse({
    id,
    titles,
    places: cleanList(draft.places),
    workModes: [...draft.workModes],
    excludedEmployers,
    backfillDays: DEFAULT_BACKFILL_DAYS,
    active: true,
  });

  return { ok: true, profile };
}
