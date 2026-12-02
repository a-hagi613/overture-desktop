import { describe, expect, test } from "bun:test";

import { SearchProfileSchema } from "@overture/shared";

import { buildSearchProfile } from "../../web/src/lib/search-profile-draft.ts";
import type { PreferenceDraft } from "../../web/src/lib/search-profile-draft.ts";

const DRAFT: PreferenceDraft = {
  titles: ["Backend", " Backend ", "Data engineering"],
  places: ["place_country_1", "place_city_9"],
  workModes: ["remote", "hybrid"],
  excludedEmployers: ["Acme Corp", "acme corp", ""],
  currentEmployer: "Old Employer",
};

describe("buildSearchProfile: the FreeHire query is exactly what the user picked (SPEC §7.0)", () => {
  test("produces a profile that passes the shared SearchProfile contract", () => {
    const result = buildSearchProfile(DRAFT, "profile-1");

    expect(result.ok).toBe(true);

    if (!result.ok) {
      return;
    }

    expect(SearchProfileSchema.safeParse(result.profile).success).toBe(true);
    expect(result.profile.places).toEqual(["place_country_1", "place_city_9"]);
    expect(result.profile.workModes).toEqual(["remote", "hybrid"]);
  });

  test("trims and de-duplicates titles", () => {
    const result = buildSearchProfile(DRAFT, "profile-1");

    expect(result.ok && result.profile.titles).toEqual([
      "Backend",
      "Data engineering",
    ]);
  });

  test("the current employer is always excluded, without duplicates", () => {
    const result = buildSearchProfile(DRAFT, "profile-1");

    expect(result.ok && result.profile.excludedEmployers).toEqual([
      "Acme Corp",
      "Old Employer",
    ]);
  });

  test("refuses a draft with no role, because FreeHire needs at least one", () => {
    const result = buildSearchProfile({ ...DRAFT, titles: [] }, "profile-1");

    expect(result).toEqual({ ok: false, error: "no_role" });
  });

  test("saves a profile with no work mode, because work mode never filters the search", () => {
    const result = buildSearchProfile({ ...DRAFT, workModes: [] }, "profile-1");

    expect(result.ok).toBe(true);

    if (result.ok) {
      expect(result.profile.workModes).toEqual([]);
      expect(SearchProfileSchema.safeParse(result.profile).success).toBe(true);
    }
  });

  test("new profiles start active with the default backfill window", () => {
    const result = buildSearchProfile(DRAFT, "profile-1");

    expect(result.ok && result.profile.active).toBe(true);
    expect(result.ok && result.profile.backfillDays).toBe(7);
  });
});
