/**
 * The role pickers' logic: how a saved role target becomes the FreeHire category the search sends (`SPEC` §7.0,
 * §7.1). The 29 categories, 272 roles and their mapping live in `freehire-role-data.ts`; this module reads them.
 *
 * A person picks the role they know and the engine asks FreeHire for the matching category; anything the person types
 * that names no category stays a title word the search sends with `q` + `q_fields=title`.
 */

import type { FreehireCategoryId } from "./freehire-categories.ts";
import {
  freehireCategoryIdForLabel,
  isFreehireCategory,
} from "./freehire-categories.ts";
import {
  CATEGORY_TO_FREEHIRE,
  ROLE_CATEGORIES,
  ROLE_OVERRIDES,
  ROLE_SUBCATEGORIES,
  ROLES,
  SUBCATEGORY_TO_FREEHIRE,
} from "./freehire-role-data.ts";
import type { RoleCategoryId, RoleOption } from "./freehire-role-data.ts";

const ROLE_BY_NAME = new Map(
  ROLES.map((role) => [role.name.toLowerCase(), role]),
);

const ROLE_BY_ID = new Map(ROLES.map((role) => [role.id, role]));

const SUBCATEGORY_BY_NAME = new Map(
  ROLE_SUBCATEGORIES.map((subcategory) => [
    subcategory.name.toLowerCase(),
    subcategory.id,
  ]),
);

const SUBCATEGORY_CATEGORIES = new Map<string, FreehireCategoryId>(
  Object.entries(SUBCATEGORY_TO_FREEHIRE),
);

const ROLE_CATEGORY_OVERRIDES = new Map<string, FreehireCategoryId>(
  Object.entries(ROLE_OVERRIDES),
);

const CATEGORY_CATEGORIES = new Map<string, FreehireCategoryId>(
  Object.entries(CATEGORY_TO_FREEHIRE),
);

const TAXONOMY_VALUES: ReadonlySet<string> = new Set<string>([
  ...ROLE_CATEGORIES.flatMap((category) => [category.id, category.name]),
  ...ROLE_SUBCATEGORIES.flatMap((sub) => [sub.id, sub.name]),
  ...ROLES.flatMap((role) => [role.id, role.name]),
]);

/**
 * @param value A query or stored target string.
 * @returns True when it is a category, subcategory or role id or name in the role taxonomy.
 */
export function isRoleTaxonomyValue(value: string): boolean {
  return TAXONOMY_VALUES.has(value);
}

const NAME_BY_ID = new Map<string, string>([
  ...ROLE_CATEGORIES.map((category) => [category.id, category.name] as const),
  ...ROLE_SUBCATEGORIES.map((sub) => [sub.id, sub.name] as const),
  ...ROLES.map((role) => [role.id, role.name] as const),
]);

/**
 * The name a person reads for a role tag or saved target.
 * @param value A category, subcategory or role id, or any other saved value.
 * @returns Its readable name, or the value unchanged for a retired label or free text.
 */
export function roleTaxonomyName(value: string): string {
  return NAME_BY_ID.get(value) ?? value;
}

const PICKABLE_ROLES = ROLES.filter((role) => !role.broad);

/**
 * The roles a person can pick: every specific role, never a catch-all.
 * @param categoryId A category to keep, or null for every category.
 * @returns The roles in taxonomy order.
 */
export function pickableRoles(
  categoryId: RoleCategoryId | null,
): readonly RoleOption[] {
  return categoryId === null
    ? PICKABLE_ROLES
    : PICKABLE_ROLES.filter((role) => role.categoryId === categoryId);
}

/**
 * @param id A category id from a picker's value.
 * @returns The category, or undefined when the value is not a category id.
 */
export function roleCategoryById(
  id: string,
): (typeof ROLE_CATEGORIES)[number] | undefined {
  return ROLE_CATEGORIES.find((category) => category.id === id);
}

const CATEGORY_BY_VALUE = new Map<string, RoleCategoryId>([
  ...ROLE_CATEGORIES.flatMap((category) => [
    [category.id, category.id] as const,
    [category.name, category.id] as const,
  ]),
  ...ROLE_SUBCATEGORIES.map((sub) => [sub.id, sub.categoryId] as const),
  ...ROLES.flatMap((role) => [
    [role.id, role.categoryId] as const,
    [role.name, role.categoryId] as const,
  ]),
]);

/**
 * The category a saved target belongs to, so a picker opens on it.
 * @param value A category or role id or name, or a subcategory id.
 * @returns Its category id, or null for a retired label or free text.
 */
export function roleCategoryOf(value: string): RoleCategoryId | null {
  return CATEGORY_BY_VALUE.get(value) ?? null;
}

function overrideForRole(
  roleId: string,
  subcategoryId: string,
): FreehireCategoryId | null {
  return (
    ROLE_CATEGORY_OVERRIDES.get(roleId) ??
    SUBCATEGORY_CATEGORIES.get(subcategoryId) ??
    null
  );
}

/**
 * The one FreeHire category a saved role target means, or null when it names none.
 *
 * Order: an id FreeHire already uses, a FreeHire category label, a taxonomy role name or id through its
 * subcategory, then a taxonomy subcategory or category id. A taxonomy category *name* is deliberately left
 * unresolved ("Data & AI" spans several FreeHire categories), and anything else was free text, which is a title
 * word the person meant as typed.
 * @param value A saved role target: a category id, a role id or name, or free text.
 * @returns The FreeHire category id, or null when the value is free text or ambiguous.
 */
export function freehireCategoryForRoleTarget(
  value: string,
): FreehireCategoryId | null {
  const trimmed = value.trim();

  if (trimmed === "") {
    return null;
  }

  if (isFreehireCategory(trimmed)) {
    return trimmed;
  }

  const byLabel = freehireCategoryIdForLabel(trimmed);

  if (byLabel !== null) {
    return byLabel;
  }

  const role =
    ROLE_BY_ID.get(trimmed) ?? ROLE_BY_NAME.get(trimmed.toLowerCase());

  if (role !== undefined) {
    return overrideForRole(role.id, role.subcategoryId);
  }

  const subcategoryId =
    SUBCATEGORY_BY_NAME.get(trimmed.toLowerCase()) ?? trimmed;

  const subcategory = SUBCATEGORY_CATEGORIES.get(subcategoryId);

  if (subcategory !== undefined) {
    return subcategory;
  }

  return (
    CATEGORY_CATEGORIES.get(trimmed) ??
    ROLE_CATEGORY_OVERRIDES.get(trimmed) ??
    null
  );
}

/** The pickers' reading of one saved role list (§7.0 step 4). */
export interface RoleTargets {
  /** The FreeHire categories to send as the `category` facet. */
  categories: readonly FreehireCategoryId[];
  /** Free-text role words to send as `q` with `q_fields=title`. */
  titleWords: readonly string[];
  /** Taxonomy values that name no single category, kept for the picker to resolve. */
  unresolved: readonly string[];
}

/**
 * Reads a saved role list as FreeHire categories plus the person's own title words.
 * @param roles The saved role targets, in saved order.
 * @returns The categories, the title words, and any ambiguous taxonomy value.
 */
export function roleTargetsOf(roles: readonly string[]): RoleTargets {
  const categories: FreehireCategoryId[] = [];
  const titleWords: string[] = [];
  const unresolved: string[] = [];

  for (const role of roles) {
    const trimmed = role.trim();

    if (trimmed === "") {
      continue;
    }

    const category = freehireCategoryForRoleTarget(trimmed);

    if (category !== null) {
      if (!categories.includes(category)) {
        categories.push(category);
      }

      continue;
    }

    if (isRoleTaxonomyValue(trimmed)) {
      if (!unresolved.includes(trimmed)) {
        unresolved.push(trimmed);
      }

      continue;
    }

    if (!titleWords.includes(trimmed)) {
      titleWords.push(trimmed);
    }
  }

  return { categories, titleWords, unresolved };
}
