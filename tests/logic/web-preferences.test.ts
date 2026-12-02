import { describe, expect, test } from "bun:test";

import { preferencesFromFacts } from "../../web/src/lib/preferences-values.ts";

describe("Preferences start from what the resume already says (SPEC §7.0)", () => {
  test("the current employer is filled in, so the search always skips it", () => {
    const values = preferencesFromFacts({
      current_employer: "Northwind Logistics",
      legal_name: "Jordan Avery",
    });

    expect(values.currentEmployer).toBe("Northwind Logistics");
    expect(values.roles).toEqual([]);
    expect(values.workModes).toEqual([]);
  });

  test("a missing or blank employer leaves the field empty, never invented", () => {
    expect(preferencesFromFacts({}).currentEmployer).toBe("");
    expect(
      preferencesFromFacts({ current_employer: "   " }).currentEmployer,
    ).toBe("");
  });
});
