import { LoadingNote } from "../components/onboarding/loading-note.tsx";
import { WaitingForAccountPanel } from "../components/accounts/waiting-for-account-panel.tsx";
import { BoardLane } from "../components/board/board-lane.tsx";
import { useLiveBoard } from "../lib/live-board.ts";
import { reviewCopy } from "../lib/review-copy.ts";
import { BOARD_COLUMNS, groupByColumn } from "../lib/board-lanes.ts";
import { useAllApplications } from "../lib/review-queries.ts";

/**
 * The board (`docs/SPEC.md` §9): six lanes, live from the engine. Each lane keeps DESIGN's 264px minimum and the
 * row scrolls in its own box, so a 1280 window never squeezes six lanes into unreadable columns.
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
        <h1 className="text-workspace-title">{reviewCopy.board.heading}</h1>
        <p className="text-sm text-muted-foreground" data-testid="board-live">
          {live ? reviewCopy.board.live : reviewCopy.board.offline}
        </p>
      </header>

      <WaitingForAccountPanel />

      {applications.data.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {reviewCopy.board.empty}
        </p>
      ) : null}

      <div className="overflow-x-auto pb-1">
        <div className="grid gap-4 md:grid-cols-3 xl:grid-flow-col xl:auto-cols-[264px] xl:grid-cols-none">
          {BOARD_COLUMNS.map((column) => (
            <BoardLane
              cards={groups[column.key]}
              column={column}
              key={column.key}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
