import { useState } from "react";

import { copy } from "../../lib/copy.ts";
import { Button } from "../ui/button.tsx";
import { Input } from "../ui/input.tsx";
import { RolePicker } from "./role-picker.tsx";

/**
 * The roles block of the Preferences form: the taxonomy picker and free title words.
 * @param props The current values and how to change the roles.
 * @param props.roles The role names picked so far.
 * @param props.onChange Called with the new list of role names.
 * @returns The roles section.
 */
export function PreferencesRolesSection({
  roles,
  onChange,
}: {
  roles: readonly string[];
  onChange: (roles: string[]) => void;
}) {
  const [titleText, setTitleText] = useState("");

  function addTitleWord() {
    const word = titleText.trim();

    if (word.length > 0) {
      onChange([...roles, word]);
    }

    setTitleText("");
  }

  return (
    <section aria-labelledby="roles-heading" className="space-y-3">
      <h2
        className="font-sans text-panel-title font-semibold"
        id="roles-heading"
      >
        {copy.preferences.rolesHeading}
      </h2>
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
    </section>
  );
}
