import { describe, expect, test } from "bun:test";

import { FACT_KEYS } from "@overture/shared";
import type { FactKey } from "@overture/shared";

import {
  GAP_FACT_KEYS,
  gapDraftFrom,
  PREFER_NOT_TO_SAY,
} from "../../web/src/lib/gap-facts.ts";

describe("the gaps screen starts from what the resume found (SPEC §7.0 step 3)", () => {
  test("every gap key is a real fact key", () => {
    for (const key of GAP_FACT_KEYS) {
      expect(FACT_KEYS.includes(key)).toBe(true);
    }
  });

  test("the optional address facts are never asked in the gaps step", () => {
    const addressKeys = [
      "street_address_line1",
      "street_address_line2",
      "postal_code",
      "state_region",
    ] as const;

    for (const key of addressKeys) {
      expect(GAP_FACT_KEYS).not.toContain(key);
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

  test("every fact the resume filled is pre-filled and editable", () => {
    const draft = gapDraftFrom({
      current_employer: "Northwind Logistics",
      email: "jordan.avery@example.test",
      legal_name: "Jordan Avery",
      phone: "+1 555 0100",
      work_auth: "Canadian citizen",
    });

    expect(draft).toMatchObject({
      email: "jordan.avery@example.test",
      legal_name: "Jordan Avery",
      phone: "+1 555 0100",
      work_auth: "Canadian citizen",
    });
    // The current employer is not one of the gap questions; it belongs to Preferences.
    expect(draft).not.toHaveProperty("current_employer");
  });

  test("the gaps the resume did not answer are blank, never invented", () => {
    const draft = gapDraftFrom({ legal_name: "Jordan Avery" });

    expect(draft.email).toBeUndefined();
    expect(draft.salary_expectation).toBeUndefined();
    expect(Object.keys(draft)).toEqual(["legal_name"]);
  });

  test("an all-space value counts as missing, so it stays askable", () => {
    const draft = gapDraftFrom({ linkedin_url: "   " });

    expect(draft).not.toHaveProperty("linkedin_url");
  });

  test("an empty profile starts with every gap blank", () => {
    expect(gapDraftFrom({})).toEqual({});
  });

  test("EEO choices offer 'prefer not to say' as a value", () => {
    expect(PREFER_NOT_TO_SAY).toBe("prefer_not_to_say");
  });
});
