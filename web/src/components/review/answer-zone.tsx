import { reviewCopy } from "../../lib/review-copy.ts";
import { isEmptyRequired, isFileAnswer } from "../../lib/review-card.ts";
import type { ReviewAnswer } from "../../lib/review-card.ts";

/**
 * What an answer with no value says on the card.
 * @param answer One answer as shown on the card.
 * @returns "Missing upload" for an empty file field, otherwise "Required and empty".
 */
function emptyNoteOf(answer: ReviewAnswer): string {
  return isFileAnswer(answer)
    ? reviewCopy.review.missingUpload
    : reviewCopy.review.emptyRequired;
}

/**
 * One zone of the card: a heading (optional) and its answers, each with its label, value and flags.
 * @param props The answers and the zone's heading.
 * @param props.answers The answers in this zone.
 * @param props.heading The zone's heading; empty for the collapsed zone.
 * @param props.attention Whether the zone is the ⚠️ attention zone.
 * @returns The zone.
 */
export function AnswerZone({
  answers,
  heading,
  attention = false,
}: {
  answers: readonly ReviewAnswer[];
  heading: string;
  attention?: boolean;
}) {
  return (
    <section
      aria-label={heading === "" ? undefined : heading}
      className="space-y-2"
    >
      {heading === "" ? null : (
        <h3
          className={
            attention ? "text-sm font-medium text-need" : "text-sm font-medium"
          }
        >
          {heading}
        </h3>
      )}
      <ul className="space-y-2">
        {answers.map((answer) => (
          <li
            className={
              attention
                ? "rounded-md border border-need p-3 text-sm"
                : "rounded-md border border-border p-3 text-sm"
            }
            data-testid="answer-row"
            key={answer.fieldId}
          >
            <p className="text-muted-foreground">{answer.label}</p>
            <p className={isEmptyRequired(answer) ? "text-need" : undefined}>
              {answer.value.trim() === "" ? emptyNoteOf(answer) : answer.value}
              {answer.flagged ? ` · ${reviewCopy.review.guessFlag}` : ""}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}
