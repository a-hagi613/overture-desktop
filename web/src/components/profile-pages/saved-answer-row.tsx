import { Pencil } from "lucide-react";
import { useState } from "react";

import { copy } from "../../lib/copy.ts";
import { Button } from "../ui/button.tsx";
import { Input } from "../ui/input.tsx";

/**
 * One saved answer: an uppercase label, the value or a "Not set" chip, and Edit on the right (Overture `fact-row`).
 * @param props The label, value, mono flag and save handler.
 * @param props.label The fact's visible label.
 * @param props.mono Whether the value uses the mono face (email).
 * @param props.onSave Called with the trimmed value.
 * @param props.saving Whether a save is in flight.
 * @param props.value The current value.
 * @returns One saved answer row.
 */
export function SavedAnswerRow({
  label,
  mono = false,
  onSave,
  saving,
  value,
}: {
  label: string;
  mono?: boolean;
  onSave: (value: string) => void;
  saving: boolean;
  value: string;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);

  if (editing) {
    return (
      <div className="flex flex-wrap items-center gap-2 border-t border-border py-4 first:border-t-0">
        <Input
          ariaLabel={label}
          className="h-9 min-w-44 flex-1 text-sm sm:max-w-md"
          onChange={(next) => {
            setDraft(next);
          }}
          value={draft}
        />
        <Button
          disabled={saving}
          onClick={() => {
            onSave(draft.trim());
            setEditing(false);
          }}
          size="sm"
        >
          {copy.settings.factsSave}
        </Button>
        <Button
          onClick={() => {
            setDraft(value);
            setEditing(false);
          }}
          size="sm"
          variant="ghost"
        >
          {copy.settings.factsCancel}
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-start justify-between gap-4 border-t border-border py-4 first:border-t-0">
      <div className="min-w-0 flex-1">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          {label}
        </p>
        <div className="mt-2">
          {value === "" ? (
            <span className="rounded-full border border-dashed border-muted-foreground px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
              {copy.settings.factsNotSet}
            </span>
          ) : (
            <p
              className={
                mono
                  ? "font-mono text-sm text-foreground"
                  : "text-sm text-foreground"
              }
            >
              {value}
            </p>
          )}
        </div>
      </div>
      <Button
        ariaLabel={`${copy.settings.factsEdit} ${label}`}
        onClick={() => {
          setDraft(value);
          setEditing(true);
        }}
        size="sm"
        variant="ghost"
      >
        <Pencil aria-hidden="true" size={14} />
        {copy.settings.factsEdit}
      </Button>
    </div>
  );
}
