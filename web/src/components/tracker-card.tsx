import type { ApplicationSummary } from "@overture/shared";

import { reasonLabel } from "../lib/needs-you.ts";
import { trackerCopy } from "../lib/tracker-copy.ts";
import { cardPillFor } from "../lib/tracker-lanes.ts";
import { CompanyAvatar } from "./company-avatar.tsx";
import { Badge } from "./ui/badge.tsx";
import { dsMono } from "./ui/ds.ts";

const EMPTY_SCORE = "—";

/** Match score from which the card shows the strong-match dot (Overture's threshold). */
const STRONG_MATCH_SCORE = 80;

/**
 * Compact application card in a Tracker lane (Overture `tracker-card.tsx`, `0f52307d`), without the drag handle:
 * a card moves only by what the person does on the sheet, never by a drag (`docs/SPEC.md` §9).
 * @param props The application, its age in days, its selection state and the open callback.
 * @param props.ageDays Whole days since the state last changed.
 * @param props.application The application summary.
 * @param props.onOpen Opens the application's sheet.
 * @param props.selected Whether the sheet is showing this card.
 * @returns The card button.
 */
export function TrackerCard(props: {
  ageDays: number;
  application: ApplicationSummary;
  onOpen: (id: string) => void;
  selected: boolean;
}) {
  const { ageDays, application, onOpen, selected } = props;
  const pill = cardPillFor(application);

  const strongMatch =
    application.score !== null && application.score >= STRONG_MATCH_SCORE;

  return (
    <article
      className={`group rounded-md border bg-card text-left transition ${
        selected
          ? "border-signal ring-1 ring-signal/30"
          : "border-border hover:border-foreground/25"
      }`}
    >
      <button
        className="block w-full cursor-pointer rounded-md p-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground"
        data-card={application.id}
        onClick={() => {
          onOpen(application.id);
        }}
        type="button"
      >
        <div className="flex items-center gap-2">
          <CompanyAvatar
            className="h-6 w-6 rounded text-xs"
            company={application.company}
          />
          <span className="min-w-0 flex-1 truncate text-xs font-medium text-muted-foreground">
            {application.company}
          </span>
          <span className={`${dsMono} shrink-0`}>{`${String(ageDays)}d`}</span>
        </div>

        <span className="mt-1.5 line-clamp-2 block break-words text-sm font-semibold leading-snug text-foreground">
          {application.title}
        </span>

        <span className="mt-1 block truncate text-xs text-muted-foreground">
          {application.place ?? trackerCopy.locationFallback}
        </span>

        {application.needsYouReason === null ? null : (
          <span className="mt-1 block truncate text-xs text-need">
            {reasonLabel(application.needsYouReason)}
          </span>
        )}

        <div className="mt-2.5 flex items-center justify-between gap-1.5 border-t border-border/60 pt-2">
          <span className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold tabular-nums">
            <span
              aria-hidden="true"
              className={`h-1.5 w-1.5 rounded-full ${strongMatch ? "bg-signal" : "bg-muted-foreground/45"}`}
            />
            <span
              className={
                strongMatch ? "text-signal-text" : "text-muted-foreground"
              }
            >
              {application.score === null
                ? EMPTY_SCORE
                : trackerCopy.matchShort(application.score)}
            </span>
          </span>
          <Badge className="max-w-full shrink truncate" variant={pill.variant}>
            {pill.label}
          </Badge>
        </div>
      </button>
    </article>
  );
}
