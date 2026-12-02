import { Pencil } from "lucide-react";

import { reviewCopy } from "../lib/review-copy.ts";
import type { ReadyWritten } from "../lib/ready-view.ts";
import { ReadyAnswerEditor } from "./ready-answer-editor.tsx";
import { ReadySourceTag } from "./ready-source-tag.tsx";
import { Button } from "./ui/button.tsx";
import { Card } from "./ui/card.tsx";
import { dsEyebrow } from "./ui/ds.ts";

/**
 * One block of written text on a Ready card: a drafted answer or a cover letter (Overture `ready-written-row.tsx`,
 * `0f52307d`). Drafted answers can be edited inline; documents are read-only here.
 * @param props The block, and the inline edit state for it.
 * @param props.block The written block.
 * @param props.draft The inline edit draft.
 * @param props.editable Whether the block is an answer the person can edit.
 * @param props.isEditing Whether this block is open for editing.
 * @param props.onCancel Invoked to cancel editing.
 * @param props.onChange Invoked as the draft changes.
 * @param props.onSave Invoked when the edit is submitted.
 * @param props.onStartEdit Invoked to start editing.
 * @param props.saving Whether a save is in flight.
 * @returns The row.
 */
export function ReadyWrittenRow({
  block,
  draft,
  editable,
  isEditing,
  onCancel,
  onChange,
  onSave,
  onStartEdit,
  saving,
}: {
  block: ReadyWritten;
  draft: string;
  editable: boolean;
  isEditing: boolean;
  onCancel: () => void;
  onChange: (value: string) => void;
  onSave: () => void;
  onStartEdit: () => void;
  saving: boolean;
}) {
  const copy = reviewCopy.ready;

  return (
    <div className="py-2.5 first:pt-0 last:pb-0">
      <div className="flex flex-col gap-1.5 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1">
          <p className={dsEyebrow}>{block.label}</p>
          {block.coverLetter ? (
            <Card className="mt-1.5 p-3">
              <p className="whitespace-pre-line text-sm leading-relaxed text-foreground">
                {block.text}
              </p>
            </Card>
          ) : (
            <p className="mt-1 whitespace-pre-line text-sm leading-relaxed text-foreground">
              {block.text}
            </p>
          )}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <ReadySourceTag kind="drafted" />
          {!editable || isEditing ? null : (
            <Button
              ariaLabel={copy.editAria(block.label)}
              onClick={onStartEdit}
              size="xs"
              variant="ghost"
            >
              <Pencil aria-hidden="true" size={13} />
              <span>{copy.edit}</span>
            </Button>
          )}
        </div>
      </div>

      {isEditing ? (
        <ReadyAnswerEditor
          draft={draft}
          label={block.label}
          onCancel={onCancel}
          onChange={onChange}
          onSubmit={onSave}
          saving={saving}
        />
      ) : null}
    </div>
  );
}
