import { useState } from "react";

import { copy } from "../../lib/copy.ts";
import { Button } from "../ui/button.tsx";
import { Input } from "../ui/input.tsx";

/**
 * The employers block of the Preferences form: the current employer, and employers to skip.
 * @param props The current values and how to change them.
 * @param props.currentEmployer The current employer, always skipped.
 * @param props.excludedEmployers The employers the user skips.
 * @param props.onCurrentEmployerChange Called with the new current employer.
 * @param props.onExcludedChange Called with the new list of skipped employers.
 * @returns The employers section.
 */
export function PreferencesEmployersSection({
  currentEmployer,
  excludedEmployers,
  onCurrentEmployerChange,
  onExcludedChange,
}: {
  currentEmployer: string;
  excludedEmployers: readonly string[];
  onCurrentEmployerChange: (value: string) => void;
  onExcludedChange: (names: string[]) => void;
}) {
  const [employerText, setEmployerText] = useState("");

  function addEmployer() {
    const name = employerText.trim();

    if (name.length > 0) {
      onExcludedChange([...excludedEmployers, name]);
    }

    setEmployerText("");
  }

  return (
    <section aria-labelledby="employers-heading" className="space-y-3">
      <h2
        className="font-sans text-panel-title font-semibold"
        id="employers-heading"
      >
        {copy.preferences.employersHeading}
      </h2>
      <div className="space-y-2">
        <label
          className="block text-sm font-semibold"
          htmlFor="current-employer"
        >
          {copy.preferences.currentEmployer}
        </label>
        <Input
          id="current-employer"
          onChange={onCurrentEmployerChange}
          placeholder={copy.preferences.currentEmployerPlaceholder}
          value={currentEmployer}
        />
      </div>
      <div className="flex gap-2">
        <Input
          ariaLabel={copy.preferences.anotherEmployer}
          onChange={setEmployerText}
          placeholder={copy.preferences.anotherEmployerPlaceholder}
          value={employerText}
        />
        <Button onClick={addEmployer} testId="employer-add" variant="secondary">
          {copy.preferences.add}
        </Button>
      </div>
      {excludedEmployers.length === 0 ? null : (
        <ul className="flex flex-wrap gap-2">
          {excludedEmployers.map((name) => (
            <li key={name}>
              <Button
                ariaLabel={copy.preferences.stopSkipping(name)}
                onClick={() => {
                  onExcludedChange(
                    excludedEmployers.filter((item) => item !== name),
                  );
                }}
                size="sm"
                variant="outline"
              >
                {`${name} ×`}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
