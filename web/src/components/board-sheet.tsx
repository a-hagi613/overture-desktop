import { useState } from "react";
import { Link } from "react-router";

import type { ApplicationDetail, ApplicationState } from "@overture/shared";

import { defaultTabFor, tabsFor } from "../lib/board-tabs.ts";
import type { BoardTab } from "../lib/board-tabs.ts";
import { trackerCopy } from "../lib/tracker-copy.ts";
import { BoardJobFacts } from "./board-job-facts.tsx";
import { BoardSheetHeader } from "./board-sheet-header.tsx";
import { BoardSheetNavigation } from "./board-sheet-navigation.tsx";
import { BoardSheetPills } from "./board-sheet-pills.tsx";
import { BoardSheetLoading } from "./board-sheet-loading.tsx";
import { BoardSheetTabs } from "./board-sheet-tabs.tsx";
import { buttonVariants } from "./ui/button-variants.ts";
import { SlideOverDrawer } from "./ui/slide-over-drawer.tsx";

/**
 * The action a card's sheet offers. Approval stays on the Ready screen, where the person checks every answer, so
 * the sheet only links there.
 * @param state The application's state.
 * @returns The link to show, or null.
 */
function actionFor(state: ApplicationState) {
  if (state === "ready") {
    return { label: trackerCopy.actions.review, to: "/ready" };
  }

  if (state === "needs_you") {
    return { label: trackerCopy.actions.needsYou, to: "/needs-you" };
  }

  return null;
}

/**
 * The application sheet (Overture `board-sheet.tsx`, `0f52307d`), a slide-over drawer over the Tracker: the title,
 * the pills and the job facts, then the tabs the detail has data for.
 * @param props The detail (or null while it loads), the position in the list and the navigation callbacks.
 * @returns The sheet.
 */
export function BoardSheet(props: {
  detail: ApplicationDetail | null;
  error: boolean;
  nextDisabled: boolean;
  onClose: () => void;
  onNext: () => void;
  onPrevious: () => void;
  onRetry: () => void;
  positionLabel: string | null;
  previousDisabled: boolean;
}) {
  const { detail, error, onClose, onRetry } = props;
  const tabs = detail === null ? [] : tabsFor(detail);
  const [chosen, setChosen] = useState<BoardTab | null>(null);
  let tab: BoardTab = "timeline";

  if (chosen !== null && tabs.includes(chosen)) {
    tab = chosen;
  } else if (detail !== null) {
    tab = defaultTabFor(detail, tabs);
  }

  const action = detail === null ? null : actionFor(detail.state);

  return (
    <SlideOverDrawer
      ariaLabel={trackerCopy.sheetLabel}
      header={
        <BoardSheetNavigation
          nextDisabled={props.nextDisabled}
          onClose={onClose}
          onNext={props.onNext}
          onPrevious={props.onPrevious}
          positionLabel={props.positionLabel}
          previousDisabled={props.previousDisabled}
        />
      }
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
      open
      title={trackerCopy.sheetLabel}
    >
      {detail === null ? (
        <BoardSheetLoading error={error} onRetry={onRetry} />
      ) : (
        <div className="px-5 pb-8 pt-2 md:px-7 md:pt-6">
          <section aria-label={trackerCopy.job.sectionLabel}>
            <BoardSheetHeader detail={detail} />
            <BoardSheetPills detail={detail} />
            <BoardJobFacts detail={detail} />
          </section>

          {action === null ? null : (
            <div className="mt-5">
              <Link
                className={buttonVariants({ size: "sm", variant: "primary" })}
                to={action.to}
              >
                {action.label}
              </Link>
            </div>
          )}

          {tabs.length === 0 ? null : (
            <>
              <hr className="mt-5 border-border" />
              <div className="mt-5">
                <BoardSheetTabs
                  detail={detail}
                  onChange={setChosen}
                  tab={tab}
                  tabs={tabs}
                />
              </div>
            </>
          )}
        </div>
      )}
    </SlideOverDrawer>
  );
}
