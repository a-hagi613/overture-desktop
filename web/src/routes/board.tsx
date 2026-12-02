import { Link } from "react-router";

import { LoadingNote } from "../components/onboarding/loading-note.tsx";
import { useLiveBoard } from "../lib/live-board.ts";
import { reviewCopy } from "../lib/review-copy.ts";
import { BOARD_COLUMNS, groupByColumn } from "../lib/board-lanes.ts";
import { reasonLabel } from "../lib/needs-you.ts";
import { useAllApplications } from "../lib/review-queries.ts";

/**
 * The board (`docs/SPEC.md` §9): six columns, live from the engine.
 * @returns The board screen.
 */
export function BoardRoute() {
  const applications = useAllApplications();
  const live = useLiveBoard();

  if (applications.isPending) {
    return <LoadingNote label={reviewCopy.common.loading} />;
  }

  if (applications.isError) {
    return (
      <p className="text-sm text-need" role="alert">
        {reviewCopy.review.loadFailed}
      </p>
    );
  }

  const groups = groupByColumn(applications.data);

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-baseline justify-between gap-4">
        <h1 className="font-serif text-[44px] leading-tight">
          {reviewCopy.board.heading}
        </h1>
        <p className="text-sm text-muted-foreground" data-testid="board-live">
          {live ? reviewCopy.board.live : reviewCopy.board.offline}
        </p>
      </header>

      {applications.data.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {reviewCopy.board.empty}
        </p>
      ) : null}

      <div className="grid gap-4 md:grid-cols-3 xl:grid-cols-6">
        {BOARD_COLUMNS.map((column) => {
          const cards = groups[column.key];

          return (
            <section
              aria-labelledby={`column-${column.key}`}
              className="space-y-3 rounded-xl border border-border bg-card p-3"
              data-testid={`column-${column.key}`}
              key={column.key}
            >
              <h2 className="text-sm font-medium" id={`column-${column.key}`}>
                {`${reviewCopy.board.columns[column.key]} ${reviewCopy.board.count(cards.length)}`}
              </h2>
              <ul className="space-y-2">
                {cards.map((application) => (
                  <li
                    className="rounded-md border border-border p-2 text-sm"
                    key={application.id}
                  >
                    <Link
                      className="block space-y-1 underline-offset-4 hover:underline"
                      to={`/applications/${application.id}`}
                    >
                      <span className="block text-muted-foreground">
                        {application.company}
                      </span>
                      <span className="block">{application.title}</span>
                    </Link>
                    {application.needsYouReason === null ? null : (
                      <span className="text-xs text-need">
                        {reasonLabel(application.needsYouReason)}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}
