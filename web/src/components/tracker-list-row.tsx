import { ChevronRight } from "lucide-react";

import type { ApplicationSummary } from "@overture/shared";

import { trackerCopy } from "../lib/tracker-copy.ts";
import { cardPillFor } from "../lib/tracker-lanes.ts";
import { CompanyAvatar } from "./company-avatar.tsx";
import { Badge } from "./ui/badge.tsx";
import { dsMono } from "./ui/ds.ts";

const UPDATED_FORMAT = new Intl.DateTimeFormat("en-US", {
  day: "numeric",
  month: "short",
});

const EMPTY_SCORE = "—";

/**
 * One row of the Tracker's List view (Overture `tracker-list-row.tsx`, `0f52307d`): the company, the role, the
 * match, the status pill, the date the state last changed, and a chevron.
 * @param props The application, its selection state and the open callback.
 * @returns The list item.
 */
export function TrackerListRow(props: {
  application: ApplicationSummary;
  onOpen: (id: string) => void;
  selected: boolean;
}) {
  const { application, onOpen, selected } = props;
  const pill = cardPillFor(application);

  const companyLine =
    application.place === null
      ? application.company
      : `${application.company} · ${application.place}`;

  const updatedText = UPDATED_FORMAT.format(
    new Date(application.stateChangedAt),
  );

  return (
    <li>
      <button
        aria-pressed={selected}
        className={`flex min-h-11 w-full flex-col gap-3 px-4 py-4 text-left transition sm:px-5 sm:py-4 lg:flex-row lg:items-center lg:gap-6 ${
          selected ? "bg-muted/60" : "hover:bg-muted/35"
        } focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-foreground`}
        data-card={application.id}
        onClick={() => {
          onOpen(application.id);
        }}
        type="button"
      >
        <div className="flex min-w-0 items-center gap-3.5 lg:flex-1">
          <CompanyAvatar company={application.company} />
          <div className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold leading-snug text-foreground">
              {application.title}
            </span>
            <span className="mt-1 block truncate text-xs text-muted-foreground">
              {companyLine}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 pt-0.5 lg:contents">
          <div className="lg:w-28 lg:shrink-0">
            {application.score === null ? (
              <span className={dsMono}>{EMPTY_SCORE}</span>
            ) : (
              <Badge className="tabular-nums" variant="signal">
                {trackerCopy.matchShort(application.score)}
              </Badge>
            )}
          </div>

          <div className="lg:w-44 lg:shrink-0">
            <Badge variant={pill.variant}>{pill.label}</Badge>
          </div>

          <div className="ml-auto flex items-center gap-2 lg:ml-0 lg:w-36 lg:shrink-0 lg:justify-end">
            <span className={dsMono}>
              {trackerCopy.list.updated(updatedText)}
            </span>
            <ChevronRight
              aria-hidden="true"
              className="shrink-0 text-muted-foreground"
              size={16}
            />
          </div>
        </div>
      </button>
    </li>
  );
}
