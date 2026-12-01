import { describe, expect, test } from "bun:test";

import {
  ACCOUNT_ATS,
  ATS_BUNDLES,
  ATS_VALUES,
  atsForFreehireSource,
  BUNDLE_A_ATS,
  BUNDLE_B_ATS,
  BUNDLE_C_ATS,
  BUNDLE_D_ATS,
  BUNDLE_BY_ATS,
  BUNDLE_PACKAGE,
  bundleForAts,
  FREEHIRE_SOURCE_TO_ATS,
  FREEHIRE_SOURCES,
  freehireSourceFilter,
  GREENHOUSE_ATS,
  isAts,
} from "@overture/shared/ats";

describe("§7.3 supported ATS families", () => {
  test("has the 28 FreeHire families plus Workday and SuccessFactors", () => {
    expect(ATS_VALUES).toHaveLength(30);
    expect(new Set(ATS_VALUES).size).toBe(30);
    expect(ACCOUNT_ATS).toEqual(["workday", "successfactors"]);

    expect(Object.keys(FREEHIRE_SOURCE_TO_ATS)).toHaveLength(30);
    expect(FREEHIRE_SOURCES).toHaveLength(30);

    const slugs = new Set<string>(FREEHIRE_SOURCES);

    for (const source of Object.keys(FREEHIRE_SOURCE_TO_ATS)) {
      expect(slugs.has(source)).toBe(true);
    }
  });

  test("keeps the bundle groupings from the spec", () => {
    expect(GREENHOUSE_ATS).toEqual(["greenhouse"]);
    expect(BUNDLE_A_ATS).toHaveLength(7);
    expect(BUNDLE_B_ATS).toHaveLength(7);
    expect(BUNDLE_C_ATS).toHaveLength(7);
    expect(BUNDLE_D_ATS).toHaveLength(6);
    expect(BUNDLE_A_ATS).toContain("lever");
    expect(BUNDLE_B_ATS).toContain("jobvite");
    expect(BUNDLE_C_ATS).toContain("join_com");
    expect(BUNDLE_D_ATS).toContain("herp");
  });

  test("puts every family in exactly one bundle", () => {
    const bundled = Object.values(ATS_BUNDLES).flat();

    expect(bundled).toHaveLength(30);
    expect(new Set(bundled)).toEqual(new Set(ATS_VALUES));

    for (const ats of ATS_VALUES) {
      expect(bundleForAts(ats)).toBe(BUNDLE_BY_ATS[ats]);
    }
  });

  test("names the package that ships each bundle", () => {
    expect(BUNDLE_PACKAGE.greenhouse).toBe("P8");
    expect(BUNDLE_PACKAGE.bundle_a).toBe("P10");
    expect(BUNDLE_PACKAGE.bundle_b).toBe("P11");
    expect(BUNDLE_PACKAGE.bundle_c).toBe("P12");
    expect(BUNDLE_PACKAGE.bundle_d).toBe("P12");
    expect(BUNDLE_PACKAGE.accounts).toBe("P13");
  });
});

describe("§7.3 FreeHire sources", () => {
  test("maps the slugs FreeHire sends to family names", () => {
    expect(atsForFreehireSource("zohorecruit")).toBe("zoho_recruit");
    expect(atsForFreehireSource("join")).toBe("join_com");
    expect(atsForFreehireSource("isolvedhire")).toBe("isolved_hire");
    expect(atsForFreehireSource("successfactors")).toBe("successfactors");
    expect(atsForFreehireSource("taleo")).toBeNull();
  });

  test("only requests the families whose adapters exist", () => {
    expect(freehireSourceFilter(["greenhouse"])).toBe("greenhouse");
    expect(freehireSourceFilter(["greenhouse", "workday"])).toBe(
      "greenhouse,workday",
    );
    expect(freehireSourceFilter([])).toBe("");
    expect(freehireSourceFilter(["greenhouse", "workday"])).not.toContain(
      "lever",
    );
  });

  test("recognises a family name", () => {
    expect(isAts("greenhouse")).toBe(true);
    expect(isAts("Greenhouse")).toBe(false);
    expect(isAts("icims")).toBe(false);
  });
});
