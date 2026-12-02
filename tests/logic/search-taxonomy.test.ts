import { describe, expect, test } from "bun:test";

import {
  FREEHIRE_CATEGORIES,
  freehireCategoryIdForLabel,
  freehireCategoryOptions,
  isFreehireCategory,
} from "@overture/shared/freehire-categories";
import {
  ROLE_CATEGORIES,
  ROLE_SUBCATEGORIES,
  ROLES,
} from "@overture/shared/freehire-role-data";
import {
  freehireCategoryForRoleTarget,
  isRoleTaxonomyValue,
  pickableRoles,
  roleCategoryById,
  roleCategoryOf,
  roleTargetsOf,
  roleTaxonomyName,
} from "@overture/shared/freehire-roles";

describe("the role pickers (§7.0 step 4)", () => {
  test("offer Overture's 29 categories and 272 roles", () => {
    expect(ROLE_CATEGORIES).toHaveLength(29);
    expect(ROLES).toHaveLength(272);
  });

  test("every role sits in a real category and subcategory", () => {
    const categoryIds = new Set(ROLE_CATEGORIES.map((category) => category.id));
    const subcategoryIds = new Set(ROLE_SUBCATEGORIES.map((sub) => sub.id));

    for (const role of ROLES) {
      expect(categoryIds.has(role.categoryId)).toBe(true);
      expect(subcategoryIds.has(role.subcategoryId)).toBe(true);
    }
  });

  test("ids are unique", () => {
    const categoryIds = ROLE_CATEGORIES.map((category) => category.id);
    const roleIds = ROLES.map((role) => role.id);

    expect(new Set(categoryIds).size).toBe(categoryIds.length);
    expect(new Set(roleIds).size).toBe(roleIds.length);
  });

  test("offer a category's specific roles and never its catch-all", () => {
    const names = pickableRoles("healthcare").map((role) => role.name);

    expect(names).toContain("Registered Nurse");
    expect(names).not.toContain("Other Health Practitioner");
    expect(
      pickableRoles("healthcare").every(
        (role) => role.categoryId === "healthcare",
      ),
    ).toBe(true);
  });

  test("read a category only from its id", () => {
    expect(roleCategoryById("software-it")?.name).toBe("Software & IT");
    expect(roleCategoryById("Software & IT")).toBeUndefined();
  });

  test("find the category a saved role, subcategory or category belongs to", () => {
    expect(roleCategoryOf("Registered Nurse")).toBe("healthcare");
    expect(roleCategoryOf("health.rn")).toBe("healthcare");
    expect(roleCategoryOf("software-it/software-engineering")).toBe(
      "software-it",
    );
    expect(roleCategoryOf("Data & AI")).toBe("data-ai");
    expect(roleCategoryOf("Supervision")).toBeNull();
    expect(roleCategoryOf("Puppetry Workshop Steward")).toBeNull();
  });

  test("name a saved taxonomy value and leave free text as given", () => {
    expect(roleTaxonomyName("sw.backend")).toBe("Backend Engineer");
    expect(roleTaxonomyName("Night baker")).toBe("Night baker");
    expect(isRoleTaxonomyValue("sw.backend")).toBe(true);
    expect(isRoleTaxonomyValue("Night baker")).toBe(false);
  });
});

describe("a saved role target becomes a FreeHire category", () => {
  test("a saved role name reads through the subcategory it sits in", () => {
    expect(freehireCategoryForRoleTarget("Backend Engineer")).toBe("backend");
    expect(freehireCategoryForRoleTarget("Frontend Engineer")).toBe("frontend");
    expect(freehireCategoryForRoleTarget("Data Scientist")).toBe(
      "data_science",
    );
    expect(freehireCategoryForRoleTarget("Registered Nurse")).toBe(
      "healthcare",
    );
    expect(freehireCategoryForRoleTarget("Technical Writer")).toBe(
      "technical_writing",
    );
  });

  test("a value that already names one FreeHire category is kept", () => {
    expect(freehireCategoryForRoleTarget("backend")).toBe("backend");
    expect(freehireCategoryForRoleTarget("Marketing")).toBe("marketing");
  });

  test("a taxonomy category name that spans several categories stays unresolved", () => {
    expect(freehireCategoryForRoleTarget("Data & AI")).toBeNull();
    expect(freehireCategoryForRoleTarget("Product & Design")).toBeNull();
    expect(freehireCategoryForRoleTarget("Night baker")).toBeNull();
    expect(freehireCategoryForRoleTarget("   ")).toBeNull();
  });

  test("splits categories from ambiguous values and keeps free text as a title word", () => {
    expect(
      roleTargetsOf([
        "Backend Engineer",
        "Registered Nurse",
        "Data & AI",
        "Night baker",
        "backend",
      ]),
    ).toEqual({
      categories: ["backend", "healthcare"],
      titleWords: ["Night baker"],
      unresolved: ["Data & AI"],
    });
  });

  test("does not repeat a category or a title word", () => {
    expect(
      roleTargetsOf([
        "backend",
        "Backend Engineer",
        "Night baker",
        "night baker",
      ]),
    ).toEqual({
      categories: ["backend"],
      titleWords: ["Night baker", "night baker"],
      unresolved: [],
    });
  });
});

describe("the FreeHire category facet", () => {
  test("lists the values the search may send, with no duplicates", () => {
    const ids = FREEHIRE_CATEGORIES.map((category) => category.id);

    expect(new Set(ids).size).toBe(ids.length);
    expect(isFreehireCategory("backend")).toBe(true);
    expect(isFreehireCategory("Backend")).toBe(false);
    expect(freehireCategoryIdForLabel("Data science")).toBe("data_science");
    expect(freehireCategoryOptions().length).toBe(FREEHIRE_CATEGORIES.length);
  });
});
