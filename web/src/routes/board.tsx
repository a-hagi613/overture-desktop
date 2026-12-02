import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";

import type { ApplicationSummary } from "@overture/shared";

import { BoardSheet } from "../components/board-sheet.tsx";
import { LoadingNote } from "../components/onboarding/loading-note.tsx";
import { PageHeader } from "../components/page-header.tsx";
import { TrackerColumn } from "../components/tracker-column.tsx";
import { TrackerListView } from "../components/tracker-list-view.tsx";
import { TrackerMobileTab } from "../components/tracker-mobile-tab.tsx";
import { Button } from "../components/ui/button.tsx";
import { SegmentedControl } from "../components/ui/segmented-control.tsx";
import { SegmentedControlItem } from "../components/ui/segmented-control-item.tsx";
import { useLiveBoard } from "../lib/live-board.ts";
import { useMediaQuery } from "../lib/use-media-query.ts";
import { reviewCopy } from "../lib/review-copy.ts";
import {
  useAllApplications,
  useApplicationDetail,
} from "../lib/review-queries.ts";
import { trackerCopy } from "../lib/tracker-copy.ts";
import {
  TRACKER_LANES,
  ageDaysSince,
  groupApplicationsByLane,
  laneForApplication,
} from "../lib/tracker-lanes.ts";
import type { TrackerLaneKey } from "../lib/tracker-lanes.ts";

type View = "board" | "list";

function isLaneKey(value: string | null): value is TrackerLaneKey {
  return value === "queue" || value === "applied" || value === "closed";
}

/**
 * The view to show: the one in the URL, or Board on a desktop window and List on a phone (Overture's default).
 * @param requested The `view` search parameter.
 * @param isDesktop Whether the window is desktop-width.
 * @returns The view.
 */
function viewFor(requested: string | null, isDesktop: boolean): View {
  if (requested === "board" || requested === "list") {
    return requested;
  }

  return isDesktop ? "board" : "list";
}

/**
 * The Application Tracker (Overture `routes/board.tsx`, `0f52307d`): the Board view with Queue and Applied lanes, a
 * Closed group behind "Show closed", a List view, and the application sheet. `?application=<id>` opens the sheet,
 * and `/applications/:id` redirects here.
 * @returns The Tracker screen.
 */
export function BoardRoute() {
  const applications = useAllApplications();

  const live = useLiveBoard();

  const isDesktop = useMediaQuery("(min-width: 1024px)");

  const [searchParams, setSearchParams] = useSearchParams();

  const [showClosed, setShowClosed] = useState(false);

  const [now, setNow] = useState(() => Date.now());

  const [mobileLane, setMobileLane] = useState<TrackerLaneKey>("applied");

  const view = viewFor(searchParams.get("view"), isDesktop);

  const selectedId = searchParams.get("application");

  const filterParam = searchParams.get("filter");

  const requestedLane = isLaneKey(filterParam) ? filterParam : null;

  const detail = useApplicationDetail(selectedId ?? undefined);

  useEffect(() => {
    const timer = globalThis.setInterval(() => {
      setNow(Date.now());
    }, 60_000);

    return () => {
      globalThis.clearInterval(timer);
    };
  }, []);

  if (applications.isPending) {
    return <LoadingNote label={reviewCopy.common.loading} />;
  }

  if (applications.isError) {
    return (
      <p className="text-sm text-need" role="alert">
        {trackerCopy.loadFailed}
      </p>
    );
  }

  const grouped = groupApplicationsByLane(applications.data);

  const allCards = TRACKER_LANES.flatMap((lane) => grouped[lane.key]);

  const closedCount = grouped.closed.length;

  const visibleLanes = TRACKER_LANES.filter(
    (lane) => lane.key !== "closed" || showClosed,
  );

  const shownLanes = new Set(visibleLanes.map((lane) => lane.key));

  const ageById = new Map(
    applications.data.map((application) => [
      application.id,
      ageDaysSince(application.stateChangedAt, now),
    ]),
  );

  const listFilter: TrackerLaneKey | "all" =
    requestedLane === null || (requestedLane === "closed" && !showClosed)
      ? "all"
      : requestedLane;

  const listCards = applications.data
    .filter((application) => {
      const lane = laneForApplication(application);

      return (
        lane !== null &&
        shownLanes.has(lane) &&
        (listFilter === "all" || lane === listFilter)
      );
    })
    .toSorted(
      (left, right) =>
        Date.parse(right.stateChangedAt) - Date.parse(left.stateChangedAt),
    );

  const navigable: readonly ApplicationSummary[] =
    view === "list" ? listCards : allCards;

  const selectedIndex = navigable.findIndex(
    (application) => application.id === selectedId,
  );

  const mobileActive =
    visibleLanes.find((lane) => lane.key === mobileLane) ?? visibleLanes[0];

  const writeParam = (
    key: "application" | "filter" | "view",
    value: string | null,
  ) => {
    const next = new URLSearchParams(searchParams);

    if (value === null || value === "") {
      next.delete(key);
    } else {
      next.set(key, value);
    }

    setSearchParams(next, { replace: key !== "application" });
  };

  const openCard = (id: string) => {
    writeParam("application", id);
  };

  const closeSheet = () => {
    writeParam("application", null);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader
        actions={
          <div className="flex flex-wrap items-center gap-2 max-md:w-full">
            {closedCount > 0 ? (
              <Button
                ariaExpanded={showClosed}
                ariaPressed={showClosed}
                className="max-md:min-h-11"
                onClick={() => {
                  setShowClosed((current) => !current);
                }}
                size="sm"
                variant="outline"
              >
                {showClosed
                  ? trackerCopy.closed.hide
                  : trackerCopy.closed.show(closedCount)}
              </Button>
            ) : null}

            <SegmentedControl
              ariaLabel={trackerCopy.views.label}
              className="gap-1 max-md:flex-1"
              onValueChange={(next) => {
                writeParam("view", next);
              }}
              value={view}
            >
              <SegmentedControlItem
                className="flex-1 md:flex-none"
                value="board"
              >
                {trackerCopy.views.board}
              </SegmentedControlItem>
              <SegmentedControlItem
                className="flex-1 md:flex-none"
                value="list"
              >
                {trackerCopy.views.list}
              </SegmentedControlItem>
            </SegmentedControl>
          </div>
        }
        lead={live ? undefined : trackerCopy.offline}
        titleNode={`${trackerCopy.titlePlain} ${trackerCopy.titleItalic}`}
      />

      {view === "list" ? (
        <TrackerListView
          counts={grouped}
          filter={listFilter}
          applications={listCards}
          lanes={visibleLanes}
          onFilter={(key) => {
            writeParam("filter", key === "all" ? null : key);
          }}
          onOpen={openCard}
          selectedId={selectedId}
        />
      ) : null}

      {view === "board" && isDesktop ? (
        <div
          className={`mt-3 grid gap-3 lg:h-[calc(100dvh-8.25rem)] lg:grid-rows-[minmax(0,1fr)] ${showClosed ? "grid-cols-3" : "grid-cols-2"}`}
        >
          {visibleLanes.map((lane) => (
            <TrackerColumn
              ageById={ageById}
              cards={grouped[lane.key]}
              dotClass={lane.dotClass}
              key={lane.key}
              label={lane.label}
              lane={lane.key}
              onOpen={openCard}
              selectedId={selectedId}
            />
          ))}
        </div>
      ) : null}

      {view === "board" && !isDesktop ? (
        <div className="mt-4">
          <div
            className="scrollbar-none -mx-4 overflow-x-auto px-4"
            data-scroll-region
          >
            <SegmentedControl
              ariaLabel={trackerCopy.stagesLabel}
              className="flex w-full gap-1"
              onValueChange={(value) => {
                if (isLaneKey(value)) {
                  setMobileLane(value);
                }
              }}
              value={mobileActive?.key ?? "applied"}
            >
              {visibleLanes.map((lane) => (
                <TrackerMobileTab
                  key={lane.key}
                  label={lane.label}
                  lane={lane.key}
                />
              ))}
            </SegmentedControl>
          </div>

          {mobileActive === undefined ? null : (
            <div className="mt-3">
              <TrackerColumn
                ageById={ageById}
                cards={grouped[mobileActive.key]}
                dotClass={mobileActive.dotClass}
                label={mobileActive.label}
                lane={mobileActive.key}
                onOpen={openCard}
                selectedId={selectedId}
              />
            </div>
          )}
        </div>
      ) : null}

      {selectedId === null ? null : (
        <BoardSheet
          detail={detail.data ?? null}
          error={detail.isError}
          nextDisabled={
            selectedIndex === -1 || selectedIndex >= navigable.length - 1
          }
          onClose={closeSheet}
          onNext={() => {
            const next = navigable[selectedIndex + 1];

            if (next !== undefined) {
              writeParam("application", next.id);
            }
          }}
          onPrevious={() => {
            const previous = navigable[selectedIndex - 1];

            if (previous !== undefined) {
              writeParam("application", previous.id);
            }
          }}
          onRetry={() => {
            void detail.refetch();
          }}
          positionLabel={
            selectedIndex === -1
              ? null
              : trackerCopy.sheetPosition(selectedIndex + 1, navigable.length)
          }
          previousDisabled={selectedIndex <= 0}
        />
      )}
    </div>
  );
}
