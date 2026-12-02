import { useState } from "react";

import { copy } from "../../lib/copy.ts";
import { Button } from "../ui/button.tsx";
import { Input } from "../ui/input.tsx";
import { RolePicker } from "./role-picker.tsx";

/**
 * The roles block of the Preferences form: the taxonomy picker and free title words. On Settings the whole block
 * starts behind a summary of the selected roles and an Edit button, so the screen does not open with the full
 * checklist (`docs/SPEC.md` §7.0). Onboarding keeps it open.
 * @param props The current values and how to change the roles.
 * @param props.collapsible Whether the picker starts behind a summary and Edit.
 * @param props.roles The role names picked so far.
 * @param props.onChange Called with the new list of role names.
 * @returns The roles section.
 */
export function PreferencesRolesSection({
  collapsible = false,
  roles,
  onChange,
}: {
  collapsible?: boolean;
  roles: readonly string[];
  onChange: (roles: string[]) => void;
}) {
  const [titleText, setTitleText] = useState("");
  const [editing, setEditing] = useState(!collapsible);

  function addTitleWord() {
    const word = titleText.trim();

    if (word.length > 0) {
      onChange([...roles, word]);
    }

    setTitleText("");
  }

  const picker = (
    <div className="space-y-4" id="roles-picker">
      <RolePicker onChange={onChange} selected={roles} />
      <div className="space-y-2">
        <label className="block text-sm font-semibold" htmlFor="title-words">
          {copy.preferences.titleWords}
        </label>
        <div className="flex gap-2">
          <Input
            id="title-words"
            onChange={setTitleText}
            placeholder={copy.preferences.titleWordsPlaceholder}
            value={titleText}
          />
          <Button onClick={addTitleWord} testId="title-add" variant="secondary">
            {copy.preferences.add}
          </Button>
        </div>
      </div>
    </div>
  );

  const summary =
    roles.length === 0 ? (
      <p className="text-sm text-muted-foreground">
        {copy.preferences.rolesNone}
      </p>
    ) : (
      <ul
        aria-label={copy.preferences.rolesHeading}
        className="flex flex-wrap gap-2"
      >
        {roles.map((name) => (
          <li key={name}>
            <span className="inline-flex min-h-9 items-center rounded-full border border-foreground bg-foreground px-3 text-xs font-semibold text-primary-ink">
              {name}
            </span>
          </li>
        ))}
      </ul>
    );

  return (
    <section aria-labelledby="roles-heading" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2
          className="font-sans text-panel-title font-semibold"
          id="roles-heading"
        >
          {copy.preferences.rolesHeading}
        </h2>
        {collapsible ? (
          <Button
            ariaControls="roles-picker"
            ariaExpanded={editing}
            onClick={() => {
              setEditing(!editing);
            }}
            size="sm"
            testId="roles-edit"
            variant="ghost"
          >
            {editing ? copy.settings.doneEditingRoles : copy.settings.editRoles}
          </Button>
        ) : null}
      </div>
      {collapsible && !editing ? summary : null}
      <div hidden={collapsible && !editing}>{picker}</div>
    </section>
  );
}
