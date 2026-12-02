import type { FactKey, FactValues } from "@overture/shared";

/**
 * The facts "Fill the gaps" may ask (`docs/SPEC.md` §7.0): contact, links, work authorization, sponsorship, salary,
 * start date and notice, relocation and the EEO choices. Anything the resume already filled is shown pre-filled so
 * the person can correct it, not asked again from scratch.
 */
export const GAP_FACT_KEYS = [
  "legal_name",
  "email",
  "phone",
  "linkedin_url",
  "work_auth",
  "sponsorship_required",
  "salary_expectation",
  "earliest_start",
  "notice_period",
  "willing_relocate",
  "eeo_gender",
  "eeo_race_ethnicity",
  "eeo_hispanic_latino",
  "eeo_veteran",
  "eeo_disability",
] as const satisfies readonly FactKey[];

/** The EEO answer for "I prefer not to say". It is a real answer, so it counts as filled. */
export const PREFER_NOT_TO_SAY = "prefer_not_to_say";

/**
 * The starting values for the gaps screen: every gap fact the resume (or an earlier visit) already answered.
 * Showing them pre-filled is what makes the extracted facts editable (`docs/SPEC.md` §7.0 step 3).
 * @param facts The confirmed facts the engine holds.
 * @returns The gap facts that have a value, keyed by fact, trimmed of an all-space value.
 */
export function gapDraftFrom(
  facts: FactValues,
): Partial<Record<FactKey, string>> {
  const draft: Partial<Record<FactKey, string>> = {};

  for (const key of GAP_FACT_KEYS) {
    const value = facts[key];

    if (value !== undefined && value.trim().length > 0) {
      draft[key] = value;
    }
  }

  return draft;
}
