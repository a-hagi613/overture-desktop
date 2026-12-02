import { Check, Pencil } from "lucide-react";
import type { ReactNode } from "react";
import { useState } from "react";

import { copy } from "../../lib/copy.ts";
import { Button } from "../ui/button.tsx";
import { Input } from "../ui/input.tsx";

/**
 * One fact on the Settings profile: its value, where it came from, and an in-place editor. Ported from Overture
 * `0f52307d:src/web/components/fact-row.tsx` and trimmed to this app's fact list.
 * @param props The label, value, source chip and save handler.
 * @param props.chip Where the fact came from, or "Not set".
 * @param props.kind Use the mono face for email.
 * @param props.label The fact's visible label.
 * @param props.onSave Called with the trimmed value.
 * @param props.saving Whether a save is in flight.
 * @param props.value The current value.
 * @returns One fact row.
 */
export function FactRow({
  chip,
  kind = "serif",
  label,
  onSave,
  saving,
  value,
}: {
  chip: ReactNode;
  kind?: "mono" | "serif";
  label: string;
  onSave: (nextValue: string) => void;
  saving: boolean;
  value: string;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);

  function commit() {
    const trimmed = draft.trim();

    if (trimmed === "") {
      return;
    }

    onSave(trimmed);
    setEditing(false);
  }

  return (
    <div className="border-t border-border py-4 first:border-t-0">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            {label}
          </p>
          {editing ? (
            <form
              className="mt-2 flex flex-wrap items-center gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                commit();
              }}
            >
              <Input
                ariaLabel={label}
                className="h-9 min-w-44 flex-1 text-sm sm:max-w-md"
                onChange={(next) => {
                  setDraft(next);
                }}
                value={draft}
              />
              <Button disabled={saving} size="sm" submit variant="primary">
                <Check aria-hidden size={14} />
                <span>{copy.settings.factsSave}</span>
              </Button>
              <Button
                onClick={() => {
                  setEditing(false);
                }}
                size="sm"
                variant="outline"
              >
                {copy.settings.factsCancel}
              </Button>
            </form>
          ) : (
            <p
              className={
                kind === "mono"
                  ? "mt-1 font-mono text-sm break-all text-foreground"
                  : "mt-1 text-base font-medium break-words text-foreground"
              }
            >
              {value === "" ? copy.settings.factsNotSet : value}
            </p>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-2.5">{chip}</div>
        </div>
        {editing ? null : (
          <Button
            ariaLabel={`${copy.settings.factsEdit} ${label}`}
            onClick={() => {
              setDraft(value);
              setEditing(true);
            }}
            size="sm"
            variant="ghost"
          >
            <Pencil aria-hidden size={14} />
            <span>{copy.settings.factsEdit}</span>
          </Button>
        )}
      </div>
    </div>
  );
}
