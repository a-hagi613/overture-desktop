import { useEffect, useRef, useState } from "react";

import { CardPlaceholder } from "../components/review/card-placeholder.tsx";
import { RejectForm } from "../components/review/reject-form.tsx";
import { ReviewCard } from "../components/review/review-card.tsx";
import { LoadingNote } from "../components/onboarding/loading-note.tsx";
import { reviewCopy } from "../lib/review-copy.ts";
import {
  actionForKey,
  actionForSwipe,
  swipeStartAllowed,
} from "../lib/review-keys.ts";
import type { ReviewAction } from "../lib/review-keys.ts";
import {
  isStaleApproval,
  useApplicationDetail,
  useApprove,
  useEditAnswers,
  useReadyQueue,
  useReject,
} from "../lib/review-queries.ts";

/**
 * Review one card at a time (`docs/SPEC.md` §9). Keys: A approve, E edit, R reject, → later. Swipe left rejects and
 * swipe right moves on; nothing is ever approved by a swipe or a timer.
 * @returns The review screen.
 */
export function ReviewRoute() {
  const queue = useReadyQueue();
  const [index, setIndex] = useState(0);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ids = queue.data?.map((application) => application.id) ?? [];
  const current = ids.length === 0 ? 0 : Math.min(index, ids.length - 1);
  const currentId = ids[current];
  const detail = useApplicationDetail(currentId);
  const approve = useApprove();
  const reject = useReject();
  const edit = useEditAnswers();

  const busy = approve.isPending || reject.isPending || edit.isPending;

  const touchStart = useRef<number | null>(null);
  const runRef = useRef<(action: ReviewAction) => void>(() => undefined);
  const editing = currentId !== undefined && editingId === currentId;

  const run = (action: ReviewAction) => {
    if (busy || currentId === undefined) {
      return;
    }

    if (action === "later") {
      setRejecting(false);
      setIndex(Math.min(current + 1, ids.length - 1));

      return;
    }

    if (action === "reject") {
      setError(null);
      setRejecting(true);

      return;
    }

    if (action === "edit") {
      setRejecting(false);
      setEditingId(currentId);

      return;
    }

    if (detail.data !== undefined) {
      setError(null);
      approve.mutate(detail.data, {
        onError: (failure) =>
          setError(
            isStaleApproval(failure)
              ? reviewCopy.review.staleHash
              : reviewCopy.review.actionFailed,
          ),
      });
    }
  };

  // The key handler is bound once and always calls the latest `run`, so it never acts on a stale card.
  useEffect(() => {
    runRef.current = run;
  });

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const { target } = event;

      const typing =
        target instanceof HTMLElement &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);

      const action = actionForKey(event.key, { typing });

      if (action !== null) {
        event.preventDefault();
        runRef.current(action);
      }
    };

    globalThis.addEventListener("keydown", onKey);

    return () => globalThis.removeEventListener("keydown", onKey);
  }, []);

  if (queue.isPending) {
    return <LoadingNote label={reviewCopy.common.loading} />;
  }

  if (queue.isError) {
    return (
      <p className="text-sm text-need" role="alert">
        {reviewCopy.review.loadFailed}
      </p>
    );
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-baseline justify-between gap-4">
        <h1 className="font-serif text-[44px] leading-tight">
          {reviewCopy.review.heading}
        </h1>
        <p className="text-sm text-muted-foreground">
          {reviewCopy.review.keysHint}
        </p>
      </header>

      {currentId === undefined || detail.data === undefined ? (
        <CardPlaceholder
          empty={currentId === undefined}
          failed={detail.isError}
        />
      ) : (
        <>
          <div
            onTouchEnd={(event) => {
              const start = touchStart.current;
              touchStart.current = null;
              const end = event.changedTouches[0]?.clientX;

              if (start === null || end === undefined) {
                return;
              }

              const action = actionForSwipe(end - start);

              if (action !== null) {
                runRef.current(action);
              }
            }}
            onTouchStart={(event) => {
              const onControl =
                event.target instanceof HTMLElement &&
                event.target.closest(
                  "button, input, textarea, select, label, a",
                ) !== null;

              touchStart.current = swipeStartAllowed({
                editing,
                startedOnControl: onControl,
              })
                ? (event.touches[0]?.clientX ?? null)
                : null;
            }}
          >
            <ReviewCard
              busy={busy}
              detail={detail.data}
              editing={editing}
              error={error}
              onApprove={() => run("approve")}
              onEditingChange={(next) => setEditingId(next ? currentId : null)}
              onLater={() => run("later")}
              onReject={() => run("reject")}
              onSaveEdits={(edits) => {
                setError(null);
                edit.mutate({ id: detail.data.id, edits });
              }}
              position={{ index: current + 1, total: ids.length }}
            />
          </div>
          {rejecting ? (
            <RejectForm
              busy={reject.isPending}
              onCancel={() => setRejecting(false)}
              onReject={(reason) => {
                setError(null);
                reject.mutate(
                  { id: detail.data.id, reason },
                  {
                    onError: () => setError(reviewCopy.review.rejectFailed),
                    onSuccess: () => setRejecting(false),
                  },
                );
              }}
            />
          ) : null}
        </>
      )}
    </div>
  );
}
