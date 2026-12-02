import { describe, expect, test } from "bun:test";

import {
  preferencesFromFacts,
  preferencesFromProfile,
} from "../../web/src/lib/preferences-values.ts";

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

describe("Settings Preferences reads back a saved profile (SPEC §7.0)", () => {
  test("a saved place id is shown by its name, not the raw id", () => {
    const values = preferencesFromProfile({
      active: true,
      backfillDays: 7,
      excludedEmployers: ["Current Co"],
      id: "default",
      places: ["city:de:berlin", "country:de"],
      titles: ["Backend Engineer"],
      workModes: ["remote"],
    });

    expect(values.places).toEqual([
      { id: "city:de:berlin", kind: "city", name: "Berlin" },
      { id: "country:de", kind: "country", name: "Germany" },
    ]);
    expect(values.roles).toEqual(["Backend Engineer"]);
    expect(values.workModes).toEqual(["remote"]);
    expect(values.excludedEmployers).toEqual(["Current Co"]);
    // The saved profile does not split out the current employer; it stays in the skipped list.
    expect(values.currentEmployer).toBe("");
  });

  test("an empty saved place list stays empty", () => {
    const values = preferencesFromProfile({
      active: true,
      backfillDays: 7,
      excludedEmployers: [],
      id: "default",
      places: [],
      titles: ["Backend Engineer"],
      workModes: [],
    });

    expect(values.places).toEqual([]);
  });
});
