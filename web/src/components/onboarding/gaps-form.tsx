import { factLabels } from "@overture/shared";
import type { FactKey, FactValues } from "@overture/shared";
import { useState } from "react";

import { copy } from "../../lib/copy.ts";
import { GAP_FACT_KEYS, PREFER_NOT_TO_SAY } from "../../lib/gap-facts.ts";
import { Button } from "../ui/button.tsx";
import { Card } from "../ui/card.tsx";
import { cn } from "../ui/cn.ts";
import { Input } from "../ui/input.tsx";

const YES_NO_KEYS: ReadonlySet<FactKey> = new Set<FactKey>([
  "sponsorship_required",
  "willing_relocate",
]);

/**
 * The gaps form: one field per gap fact, pre-filled with what the resume already answered so it can be corrected.
 * @param props The starting values and how to save.
 * @param props.initial The facts the engine already holds.
 * @param props.onSave Called with the answers the user gave.
 * @param props.saving Whether a save is in flight.
 * @param props.failed Whether the last save failed.
 * @returns The form.
 */
export function GapsForm({
  initial,
  onSave,
  saving,
  failed,
}: {
  initial: Partial<Record<FactKey, string>>;
  onSave: (values: FactValues) => void;
  saving: boolean;
  failed: boolean;
}) {
  const [values, setValues] =
    useState<Partial<Record<FactKey, string>>>(initial);

  return (
    <form
      className="space-y-6"
      onSubmit={(event) => {
        event.preventDefault();
        onSave(values);
      }}
    >
      <Card
        className="grid gap-5 p-6 sm:grid-cols-2"
        ariaLabelledBy="gaps-title"
      >
        <h2
          className="font-serif text-card-title sm:col-span-2"
          id="gaps-title"
        >
          {copy.gaps.heading}
        </h2>
        <p className="text-sm leading-relaxed text-muted-foreground sm:col-span-2">
          {copy.gaps.editNote}
        </p>
        {GAP_FACT_KEYS.map((key) => (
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
                    ariaLabel={`${copy.gaps.preferNot} for ${factLabels[key]}`}
                    ariaPressed={values[key] === PREFER_NOT_TO_SAY}
                    className={cn(
                      "shrink-0 rounded-full",
                      values[key] === PREFER_NOT_TO_SAY &&
                        "border-foreground bg-foreground text-primary-ink hover:border-foreground hover:bg-foreground",
                    )}
                    onClick={() => {
                      setValues({
                        ...values,
                        [key]:
                          values[key] === PREFER_NOT_TO_SAY
                            ? ""
                            : PREFER_NOT_TO_SAY,
                      });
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
