import { Link } from "react-router";

import { LoadingNote } from "../components/onboarding/loading-note.tsx";
import { reviewCopy } from "../lib/review-copy.ts";
import { useReadyQueue } from "../lib/review-queries.ts";

/**
 * The Ready list: every card waiting for a decision. Opening one goes to the one-at-a-time review (§9).
 * @returns The Ready screen.
 */
export function ReadyRoute() {
  const ready = useReadyQueue();

  if (ready.isPending) {
    return <LoadingNote label={reviewCopy.common.loading} />;
  }

  if (ready.isError) {
    return (
      <p className="text-sm text-need" role="alert">
        {reviewCopy.review.loadFailed}
      </p>
    );
  }

  return (
    <div className="space-y-6">
      <h1 className="font-serif text-[44px] leading-tight">
        {reviewCopy.ready.heading}
      </h1>
      {ready.data.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {reviewCopy.ready.empty}
        </p>
      ) : (
        <ul className="space-y-2">
          {ready.data.map((application) => (
            <li
              className="flex items-center justify-between gap-4 rounded-md border border-border p-3"
              key={application.id}
            >
              <span>
                <span className="block text-sm text-muted-foreground">
                  {application.company}
                </span>
                <span className="block">{application.title}</span>
              </span>
              <Link
                className="text-sm underline-offset-4 hover:underline"
                to="/review"
              >
                {reviewCopy.ready.open}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
