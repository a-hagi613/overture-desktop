import type { ReviewAnswer } from "../lib/review-card.ts";
import { reviewCopy } from "../lib/review-copy.ts";
import type { ReadySections } from "../lib/ready-view.ts";
import { ReadyWrittenRow } from "./ready-written-row.tsx";
import { ReadySavedGrid } from "./ready-saved-grid.tsx";
import { dsEyebrow } from "./ui/ds.ts";

/**
 * The answer breakdown in the inspection drawer: written text first, then the prepared answers (Overture
 * `ready-answers-panel.tsx`, `0f52307d`).
 * @param props The card's sections, the edit state and the callbacks.
 * @param props.answers Every answer on the card, so a written answer can be found for editing.
 * @param props.draft The inline edit draft.
 * @param props.editing The field being edited, or null.
 * @param props.expanded Whether the saved answers overflow is open.
 * @param props.onCancelEdit Invoked when editing is cancelled.
 * @param props.onChangeDraft Invoked as the draft changes.
 * @param props.onEdit Invoked to start editing a written or prepared answer.
 * @param props.onSave Invoked to save an edited answer.
 * @param props.onToggle Invoked by the overflow toggle.
 * @param props.saving Whether a save is in flight.
 * @param props.sections The card's sections.
 * @returns The panel.
 */
export function ReadyAnswersPanel({
  answers,
  draft,
  editing,
  expanded,
  onCancelEdit,
  onChangeDraft,
  onEdit,
  onSave,
  onToggle,
  saving,
  sections,
}: {
  answers: readonly ReviewAnswer[];
  draft: string;
  editing: string | null;
  expanded: boolean;
  onCancelEdit: () => void;
  onChangeDraft: (value: string) => void;
  onEdit: (answer: ReviewAnswer) => void;
  onSave: (answer: ReviewAnswer) => void;
  onToggle: () => void;
  saving: boolean;
  sections: ReadySections;
}) {
  const copy = reviewCopy.ready;
  const writtenAnswers = sections.written.filter((block) => !block.coverLetter);
  const documents = sections.written.filter((block) => block.coverLetter);
  const savedCount = sections.saved.length;

  if (sections.written.length === 0 && savedCount === 0) {
    return null;
  }

  return (
    <div>
      {sections.written.length === 0 ? null : (
        <div>
          <p className={dsEyebrow}>{copy.writtenTitle}</p>
          <div className="mt-1.5 divide-y divide-border">
            {[...writtenAnswers, ...documents].map((block) => {
              const answer = block.key.startsWith("answer-")
                ? answers.find((item) => `answer-${item.fieldId}` === block.key)
                : undefined;

              return (
                <ReadyWrittenRow
                  block={block}
                  draft={draft}
                  editable={answer !== undefined}
                  isEditing={answer !== undefined && editing === answer.fieldId}
                  key={block.key}
                  onCancel={onCancelEdit}
                  onChange={onChangeDraft}
                  onSave={() => {
                    if (answer !== undefined) {
                      onSave(answer);
                    }
                  }}
                  onStartEdit={() => {
                    if (answer !== undefined) {
                      onEdit(answer);
                    }
                  }}
                  saving={saving}
                />
              );
            })}
          </div>
        </div>
      )}

      {savedCount === 0 ? null : (
        <div className={sections.written.length > 0 ? "mt-3" : ""}>
          <ReadySavedGrid
            compactLimit={sections.written.length > 0 ? 4 : 6}
            draft={draft}
            editingId={editing}
            expanded={expanded}
            onCancel={onCancelEdit}
            onChange={onChangeDraft}
            onSave={onSave}
            onStartEdit={onEdit}
            onToggle={onToggle}
            saved={sections.saved}
            saving={saving}
          />
        </div>
      )}
    </div>
  );
}
