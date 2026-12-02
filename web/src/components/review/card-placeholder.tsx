import { LoadingNote } from "../onboarding/loading-note.tsx";
import { reviewCopy } from "../../lib/review-copy.ts";

/**
 * What the review area shows instead of a card: nothing left, a failed load, or a load in progress.
 * @param props Whether the queue is empty and whether the card failed to load.
 * @param props.empty True when no card is waiting.
 * @param props.failed True when the card did not load.
 * @returns A short status line.
 */
export function CardPlaceholder({
  empty,
  failed,
}: {
  empty: boolean;
  failed: boolean;
}) {
  if (failed) {
    return (
      <p className="text-sm text-need" role="alert">
        {reviewCopy.review.loadFailed}
      </p>
    );
  }

  if (empty) {
    return (
      <p className="text-sm text-muted-foreground">{reviewCopy.review.empty}</p>
    );
  }

  return <LoadingNote label={reviewCopy.common.loading} />;
}
