import { reviewCopy } from "../lib/review-copy.ts";
import { Button } from "./ui/button.tsx";
import { Textarea } from "./ui/textarea.tsx";

/**
 * Inline answer edit form used inside a Ready answer row or grid cell (Overture `ready-answer-editor.tsx`,
 * `0f52307d`). Every answer is edited as a textarea, so a long answer is never cut off.
 * @param props Form state and callbacks.
 * @param props.draft The controlled draft text.
 * @param props.label The question the answer belongs to.
 * @param props.onCancel Invoked when editing is cancelled.
 * @param props.onChange Invoked as the user types.
 * @param props.onSubmit Invoked when the form is submitted.
 * @param props.saving Whether a save is in flight.
 * @returns The edit form.
 */
export function ReadyAnswerEditor({
  draft,
  label,
  onCancel,
  onChange,
  onSubmit,
  saving,
}: {
  draft: string;
  label: string;
  onCancel: () => void;
  onChange: (value: string) => void;
  onSubmit: () => void;
  saving: boolean;
}) {
  const copy = reviewCopy.ready;

  return (
    <form
      className="mt-2.5 flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <Textarea
        ariaLabel={copy.editLabel(label)}
        className="min-h-20 bg-background px-3 py-2"
        onChange={(event) => {
          onChange(event.target.value);
        }}
        value={draft}
      />
      <div className="flex items-center gap-2">
        <Button disabled={saving} size="sm" submit variant="primary">
          {saving ? copy.saving : copy.save}
        </Button>
        <Button onClick={onCancel} size="sm" variant="outline">
          {copy.cancel}
        </Button>
      </div>
    </form>
  );
}
