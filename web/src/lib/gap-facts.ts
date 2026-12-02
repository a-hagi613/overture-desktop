import type { FactKey, FactValues } from "@overture/shared";

/**
 * The facts "Fill the gaps" may ask (`docs/SPEC.md` §7.0): contact, links, work authorization, sponsorship, salary,
 * start date and notice, relocation and the EEO choices. Anything the resume already filled is never asked again.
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
 * The gap facts that still have no value.
 * @param facts The confirmed facts the engine holds.
 * @returns The keys to ask, in the screen's order. An all-space value counts as missing.
 */
export function missingGapFacts(facts: FactValues): FactKey[] {
  return GAP_FACT_KEYS.filter((key) => {
    const value = facts[key];

    return value === undefined || value.trim().length === 0;
  });
}
