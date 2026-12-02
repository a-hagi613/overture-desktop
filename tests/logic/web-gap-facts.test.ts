import { describe, expect, test } from "bun:test";

import { FACT_KEYS } from "@overture/shared";
import type { FactKey, FactValues } from "@overture/shared";

import {
  GAP_FACT_KEYS,
  missingGapFacts,
  PREFER_NOT_TO_SAY,
} from "../../web/src/lib/gap-facts.ts";

describe("missingGapFacts: 'Fill the gaps' asks only what is missing (SPEC §7.0)", () => {
  test("every gap key is a real fact key", () => {
    for (const key of GAP_FACT_KEYS) {
      expect(FACT_KEYS.includes(key)).toBe(true);
    }
  });

  test("covers contact, links, work authorization, salary, start, relocation and EEO", () => {
    const expected: FactKey[] = [
      "legal_name",
      "email",
      "phone",
      "linkedin_url",
      "work_auth",
      "sponsorship_required",
      "salary_expectation",
      "earliest_start",
      "willing_relocate",
      "eeo_gender",
      "eeo_veteran",
    ];

    const gapKeys: readonly FactKey[] = GAP_FACT_KEYS;

    for (const key of expected) {
      expect(gapKeys).toContain(key);
    }
  });

  test("a fresh profile asks every gap", () => {
    expect(missingGapFacts({})).toEqual([...GAP_FACT_KEYS]);
  });

  test("facts already filled from the resume are not asked again", () => {
    const facts: FactValues = {
      legal_name: "Alex Example",
      email: "alex@example.test",
      phone: "+1 555 0100",
    };

    const missing = missingGapFacts(facts);

    expect(missing).not.toContain("legal_name");
    expect(missing).not.toContain("email");
    expect(missing).not.toContain("phone");
    expect(missing).toContain("linkedin_url");
  });

  test("an empty string counts as missing", () => {
    expect(missingGapFacts({ linkedin_url: "   " })).toContain("linkedin_url");
  });

  test("returns nothing once every gap is answered", () => {
    const answered: Partial<Record<FactKey, string>> = {};

    for (const key of GAP_FACT_KEYS) {
      answered[key] = "answered";
    }

    expect(missingGapFacts(answered)).toEqual([]);
  });

  test("EEO choices offer 'prefer not to say' as a value", () => {
    expect(PREFER_NOT_TO_SAY).toBe("prefer_not_to_say");
  });
});
