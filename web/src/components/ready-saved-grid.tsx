import { Pencil } from "lucide-react";

import type { ReviewAnswer } from "../lib/review-card.ts";
import { reviewCopy } from "../lib/review-copy.ts";
import { readySourceKind } from "../lib/ready-view.ts";
import { ReadyAnswerEditor } from "./ready-answer-editor.tsx";
import { ReadySourceTag } from "./ready-source-tag.tsx";
import { Button } from "./ui/button.tsx";
import { dsEyebrow } from "./ui/ds.ts";

/**
 * Two-column grid of the prepared answers, with an overflow toggle past the compact limit (Overture
 * `ready-saved-grid.tsx`, `0f52307d`). The resume chip is left out: the engine's detail holds no resume file name.
 * @param props Grid items, inline edit state and the overflow toggle.
 * @param props.compactLimit How many answers show before the toggle.
 * @param props.draft The inline edit draft.
 * @param props.editingId The field being edited, or null.
 * @param props.expanded Whether the overflow is open.
 * @param props.onCancel Invoked when editing is cancelled.
 * @param props.onChange Invoked as the draft changes.
 * @param props.onSave Invoked when an edit is submitted.
 * @param props.onStartEdit Invoked to start editing an answer.
 * @param props.onToggle Invoked by the overflow toggle.
 * @param props.saved The prepared answers.
 * @param props.saving Whether a save is in flight.
 * @returns The grid.
 */
export function ReadySavedGrid({
  compactLimit,
  draft,
  editingId,
  expanded,
  onCancel,
  onChange,
  onSave,
  onStartEdit,
  onToggle,
  saved,
  saving,
}: {
  compactLimit: number;
  draft: string;
  editingId: string | null;
  expanded: boolean;
  onCancel: () => void;
  onChange: (value: string) => void;
  onSave: (answer: ReviewAnswer) => void;
  onStartEdit: (answer: ReviewAnswer) => void;
  onToggle: () => void;
  saved: readonly ReviewAnswer[];
  saving: boolean;
}) {
  const copy = reviewCopy.ready;
  const editedIndex = saved.findIndex((answer) => answer.fieldId === editingId);
  const showAll = expanded || editedIndex >= compactLimit;
  const visible = showAll ? saved : saved.slice(0, compactLimit);
  const hiddenCount = saved.length - compactLimit;

  return (
    <div>
      <p className={dsEyebrow}>{copy.savedTitle}</p>
      <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
        {visible.map((answer) => {
          const isEditing = editingId === answer.fieldId;

          return (
            <div
              className={`rounded-md border border-border bg-muted/25 px-3 py-2.5 ${isEditing ? "sm:col-span-2" : ""}`}
              key={answer.fieldId}
            >
              <div className="flex items-center justify-between gap-2">
                <p className={`${dsEyebrow} min-w-0 truncate`}>
                  {answer.label}
                </p>
                {isEditing || answer.fieldType === "file" ? null : (
                  <Button
                    ariaLabel={copy.editAria(answer.label)}
                    onClick={() => {
                      onStartEdit(answer);
                    }}
                    size="xs"
                    variant="ghost"
                  >
                    <Pencil aria-hidden="true" size={12} />
                    <span className="sr-only">{copy.edit}</span>
                  </Button>
                )}
              </div>
              <p className="mt-0.5 break-words text-sm text-foreground">
                {answer.value}
              </p>
              <div className="mt-1.5">
                <ReadySourceTag kind={readySourceKind(answer)} />
              </div>
              {isEditing ? (
                <ReadyAnswerEditor
                  draft={draft}
                  label={answer.label}
                  onCancel={onCancel}
                  onChange={onChange}
                  onSubmit={() => {
                    onSave(answer);
                  }}
                  saving={saving}
                />
              ) : null}
            </div>
          );
        })}
      </div>

      {hiddenCount > 0 ? (
        <div className="mt-2 flex justify-end">
          <Button onClick={onToggle} size="xs" variant="ghost">
            {expanded ? copy.showLess : copy.showMore(hiddenCount)}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
