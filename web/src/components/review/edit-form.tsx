import { useState } from "react";

import { Button } from "../ui/button.tsx";
import { reviewCopy } from "../../lib/review-copy.ts";
import { isFileAnswer } from "../../lib/review-card.ts";
import type { ReviewAnswer } from "../../lib/review-card.ts";

export interface AnswerEdit {
  fieldId: string;
  value: string;
  remember: boolean;
}

/**
 * Edits every answer on the card. Only changed answers are sent; ticking Remember also saves them to the question
 * bank (`docs/SPEC.md` §8).
 * @param props The answers to edit and the save and cancel handlers.
 * @param props.answers The answers as the card shows them.
 * @param props.busy Whether a save is already running.
 * @param props.onSave Called with the changed answers.
 * @param props.onCancel Called when the user leaves edit mode.
 * @returns The edit form.
 */
export function EditForm({
  answers,
  busy,
  onSave,
  onCancel,
}: {
  answers: readonly ReviewAnswer[];
  busy: boolean;
  onSave: (edits: AnswerEdit[]) => void;
  onCancel: () => void;
}) {
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(answers.map((answer) => [answer.fieldId, answer.value])),
  );

  const [remember, setRemember] = useState<Record<string, boolean>>({});

  const changed = answers.filter(
    (answer) => (values[answer.fieldId] ?? answer.value) !== answer.value,
  );

  return (
    <form
      className="space-y-4 rounded-md border border-border p-4"
      data-testid="edit-form"
      onSubmit={(event) => {
        event.preventDefault();
        onSave(
          changed.map((answer) => ({
            fieldId: answer.fieldId,
            value: values[answer.fieldId] ?? "",
            remember: remember[answer.fieldId] === true,
          })),
        );
      }}
    >
      {answers.map((answer) => (
        <div className="space-y-1" key={answer.fieldId}>
          <label
            className="block text-sm text-muted-foreground"
            htmlFor={`edit-${answer.fieldId}`}
          >
            {answer.label}
          </label>
          {isFileAnswer(answer) && answer.value.trim() === "" ? (
            // A file field takes an upload, not typing: the card asks for it and the fill attaches it (§10.2).
            <p className="text-sm text-need" id={`edit-${answer.fieldId}`}>
              {reviewCopy.review.missingUpload}
            </p>
          ) : (
            <input
              className="w-full rounded-md border border-border bg-input px-3 py-2 text-sm"
              id={`edit-${answer.fieldId}`}
              onChange={(event) =>
                setValues((previous) => ({
                  ...previous,
                  [answer.fieldId]: event.target.value,
                }))
              }
              value={values[answer.fieldId] ?? ""}
            />
          )}
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <input
              checked={remember[answer.fieldId] === true}
              onChange={(event) =>
                setRemember((previous) => ({
                  ...previous,
                  [answer.fieldId]: event.target.checked,
                }))
              }
              type="checkbox"
            />
            {reviewCopy.review.remember}
          </label>
        </div>
      ))}
      <p className="text-xs text-muted-foreground">
        {reviewCopy.review.rememberHelp}
      </p>
      <div className="flex gap-3">
        <Button
          disabled={busy || changed.length === 0}
          submit
          testId="save-edits"
          variant="primary"
        >
          {reviewCopy.review.saveEdits}
        </Button>
        <Button onClick={onCancel} variant="ghost">
          {reviewCopy.review.cancelEdit}
        </Button>
      </div>
    </form>
  );
}
