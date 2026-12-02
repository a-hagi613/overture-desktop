import { factLabels } from "@overture/shared";
import type { FactKey, FactValues } from "@overture/shared";
import { useState } from "react";

import { copy } from "../../lib/copy.ts";
import { PREFER_NOT_TO_SAY } from "../../lib/gap-facts.ts";
import { Button } from "../ui/button.tsx";
import { Card } from "../ui/card.tsx";
import { Input } from "../ui/input.tsx";

const YES_NO_KEYS: ReadonlySet<FactKey> = new Set<FactKey>([
  "sponsorship_required",
  "willing_relocate",
]);

/**
 * The gaps form: one field per missing fact, with yes/no choices and a prefer-not-to-say button for EEO.
 * @param props The missing facts and how to save.
 * @param props.missing The facts still to ask.
 * @param props.onSave Called with the answers the user gave.
 * @param props.saving Whether a save is in flight.
 * @param props.failed Whether the last save failed.
 * @returns The form.
 */
export function GapsForm({
  missing,
  onSave,
  saving,
  failed,
}: {
  missing: readonly FactKey[];
  onSave: (values: FactValues) => void;
  saving: boolean;
  failed: boolean;
}) {
  const [values, setValues] = useState<Partial<Record<FactKey, string>>>({});

  return (
    <form
      className="space-y-6"
      onSubmit={(event) => {
        event.preventDefault();
        onSave(values);
      }}
    >
      {missing.length === 0 ? (
        <Card className="p-6" ariaLabelledBy="nothing-missing">
          <p
            className="text-sm leading-relaxed text-muted-foreground"
            id="nothing-missing"
          >
            {copy.gaps.nothingMissing}
          </p>
        </Card>
      ) : (
        <Card
          className="grid gap-5 p-6 sm:grid-cols-2"
          ariaLabelledBy="gaps-title"
        >
          <h2 className="font-serif text-[28px] sm:col-span-2" id="gaps-title">
            {copy.gaps.heading}
          </h2>
          {missing.map((key) => (
            <div className="space-y-2" key={key}>
              <label
                className="block text-sm font-semibold"
                htmlFor={`fact-${key}`}
              >
                {factLabels[key]}
              </label>
              {YES_NO_KEYS.has(key) ? (
                <select
                  className="h-12 w-full rounded-md border border-input bg-card px-3.5 text-sm"
                  id={`fact-${key}`}
                  onChange={(event) =>
                    setValues({ ...values, [key]: event.target.value })
                  }
                  value={values[key] ?? ""}
                >
                  <option value="">{copy.gaps.choose}</option>
                  <option value="yes">{copy.gaps.yes}</option>
                  <option value="no">{copy.gaps.no}</option>
                </select>
              ) : (
                <div className="flex gap-2">
                  <Input
                    id={`fact-${key}`}
                    name={key}
                    onChange={(value) => setValues({ ...values, [key]: value })}
                    value={values[key] ?? ""}
                  />
                  {key.startsWith("eeo_") ? (
                    <Button
                      className="shrink-0"
                      onClick={() => {
                        setValues({ ...values, [key]: PREFER_NOT_TO_SAY });
                      }}
                      size="default"
                      variant="secondary"
                    >
                      {copy.gaps.preferNot}
                    </Button>
                  ) : null}
                </div>
              )}
            </div>
          ))}
        </Card>
      )}
      {failed ? (
        <p className="text-sm text-need" role="alert">
          {copy.gaps.saveFailed}
        </p>
      ) : null}
      <div className="flex justify-end">
        <Button disabled={saving} submit size="lg" testId="gaps-submit">
          {saving ? copy.gaps.saving : copy.gaps.save}
        </Button>
      </div>
    </form>
  );
}
