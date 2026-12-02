import { copy } from "../../lib/copy.ts";
import type { WorkMode } from "../../lib/preferences-values.ts";
import type { Place } from "../../lib/onboarding-api.ts";
import { cn } from "../ui/cn.ts";
import { PlacePicker } from "./place-picker.tsx";

const WORK_MODES: readonly { id: WorkMode; label: string }[] = [
  { id: "remote", label: copy.preferences.remote },
  { id: "hybrid", label: copy.preferences.hybrid },
  { id: "onsite", label: copy.preferences.onsite },
];

/**
 * The places and work-mode block of the Preferences form.
 * @param props The current places and work modes, and how to change them.
 * @param props.places The places picked so far.
 * @param props.workModes The work modes picked so far.
 * @param props.onPlacesChange Called with the new places.
 * @param props.onWorkModesChange Called with the new work modes.
 * @returns The places section.
 */
export function PreferencesPlacesSection({
  places,
  workModes,
  onPlacesChange,
  onWorkModesChange,
}: {
  places: readonly Place[];
  workModes: readonly WorkMode[];
  onPlacesChange: (places: Place[]) => void;
  onWorkModesChange: (workModes: WorkMode[]) => void;
}) {
  function toggleMode(mode: WorkMode) {
    onWorkModesChange(
      workModes.includes(mode)
        ? workModes.filter((item) => item !== mode)
        : [...workModes, mode],
    );
  }

  return (
    <section aria-labelledby="places-heading" className="space-y-3">
      <h2
        className="font-sans text-panel-title font-semibold"
        id="places-heading"
      >
        {copy.preferences.placesHeading}
      </h2>
      <PlacePicker onChange={onPlacesChange} selected={places} />
      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold">
          {copy.preferences.workMode}
        </legend>
        <div className="flex flex-wrap gap-2">
          {WORK_MODES.map((mode) => {
            const pressed = workModes.includes(mode.id);

            return (
              <button
                aria-pressed={pressed}
                className={cn(
                  "min-h-11 rounded-full border border-input px-4 text-sm font-semibold text-muted-foreground hover:bg-muted",
                  pressed &&
                    "border-foreground bg-foreground text-primary-ink hover:bg-foreground",
                )}
                key={mode.id}
                onClick={() => {
                  toggleMode(mode.id);
                }}
                type="button"
              >
                {mode.label}
              </button>
            );
          })}
        </div>
      </fieldset>
    </section>
  );
}
