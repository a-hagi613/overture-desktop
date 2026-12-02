import { useState } from "react";

import { copy } from "../../lib/copy.ts";
import { pickableRoles, ROLE_CATEGORIES } from "../../lib/role-taxonomy.ts";
import type { RoleCategoryId } from "../../lib/role-taxonomy.ts";
import { cn } from "../ui/cn.ts";

const FIRST_CATEGORY = ROLE_CATEGORIES[0].id;

/**
 * Picks roles from Overture's taxonomy: a category, then the specific roles inside it (`docs/SPEC.md` §7.0).
 * Only specific roles are pickable here; catch-all roles are reached by choosing their category. On phones the
 * categories are a single select, so the roles list is the only long thing on screen; picks stay visible above it.
 * @param props The picked role names and how to change them.
 * @param props.selected The role names picked so far.
 * @param props.onChange Called with the new list of role names.
 * @returns The category control, the picks, and the role checkboxes.
 */
export function RolePicker({
  selected,
  onChange,
}: {
  selected: readonly string[];
  onChange: (roles: string[]) => void;
}) {
  const [categoryId, setCategoryId] = useState<RoleCategoryId>(FIRST_CATEGORY);
  const roles = pickableRoles(categoryId);

  const categoryName =
    ROLE_CATEGORIES.find((item) => item.id === categoryId)?.name ?? "";

  function toggle(name: string) {
    onChange(
      selected.includes(name)
        ? selected.filter((value) => value !== name)
        : [...selected, name],
    );
  }

  return (
    <div className="space-y-4">
      <div className="space-y-2 md:hidden">
        <label className="block text-sm font-semibold" htmlFor="role-category">
          {copy.preferences.categoryLabel}
        </label>
        <select
          className="h-12 w-full rounded-md border border-input bg-card px-3.5 text-sm"
          id="role-category"
          onChange={(event) => {
            const picked = ROLE_CATEGORIES.find(
              (category) => category.id === event.target.value,
            );

            if (picked !== undefined) {
              setCategoryId(picked.id);
            }
          }}
          value={categoryId}
        >
          {ROLE_CATEGORIES.map((category) => (
            <option key={category.id} value={category.id}>
              {category.name}
            </option>
          ))}
        </select>
      </div>
      <fieldset
        aria-label={copy.preferences.categories}
        className="m-0 hidden min-w-0 flex-wrap gap-2 border-0 p-0 md:flex"
      >
        {ROLE_CATEGORIES.map((category) => (
          <button
            aria-pressed={category.id === categoryId}
            className={cn(
              "rounded-full border border-input px-3 py-1.5 text-xs font-semibold text-muted-foreground transition hover:bg-muted hover:text-foreground",
              category.id === categoryId &&
                "border-foreground bg-foreground text-primary-ink hover:bg-foreground",
            )}
            key={category.id}
            onClick={() => {
              setCategoryId(category.id);
            }}
            type="button"
          >
            {category.name}
          </button>
        ))}
      </fieldset>
      {selected.length === 0 ? null : (
        <ul
          aria-label={copy.preferences.rolesHeading}
          className="flex flex-wrap gap-2"
        >
          {selected.map((name) => (
            <li key={name}>
              <button
                aria-label={copy.preferences.removeRole(name)}
                className="min-h-11 rounded-full border border-foreground bg-foreground px-3 text-xs font-semibold text-primary-ink"
                onClick={() => {
                  toggle(name);
                }}
                type="button"
              >
                {`${name} ×`}
              </button>
            </li>
          ))}
        </ul>
      )}
      <fieldset className="grid gap-2 sm:grid-cols-2">
        <legend className="sr-only">{categoryName}</legend>
        {roles.map((role) => (
          <label
            className="flex min-h-11 cursor-pointer items-center gap-3 rounded-md border border-border bg-card px-3 text-sm hover:bg-muted"
            key={role.id}
          >
            <input
              checked={selected.includes(role.name)}
              className="h-4 w-4 accent-foreground"
              onChange={() => {
                toggle(role.name);
              }}
              type="checkbox"
              value={role.name}
            />
            <span>{role.name}</span>
          </label>
        ))}
      </fieldset>
      <p className="text-xs text-muted-foreground">
        {selected.length === 0
          ? copy.preferences.rolesNone
          : copy.preferences.rolesPicked(selected.length, selected.join(", "))}
      </p>
    </div>
  );
}
