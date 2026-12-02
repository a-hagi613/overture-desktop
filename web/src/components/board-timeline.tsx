import type { ApplicationDetail } from "@overture/shared";

import { trackerCopy } from "../lib/tracker-copy.ts";
import { dsMono } from "./ui/ds.ts";

const STAMP_FORMAT = new Intl.DateTimeFormat("en-US", {
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  month: "short",
});

/**
 * The sheet's Timeline tab (Overture `board-timeline.tsx`, `0f52307d`): the application's events, newest first, on
 * a dotted rail. The engine gives each event a kind and a summary; a summary is shown as the body.
 * @param props The application detail.
 * @param props.detail The application the sheet shows.
 * @returns The timeline.
 */
export function BoardTimeline({ detail }: { detail: ApplicationDetail }) {
  if (detail.timeline.length === 0) {
    return (
      <p className="pt-5 text-sm text-muted-foreground">
        {trackerCopy.timeline.empty}
      </p>
    );
  }

  const events = detail.timeline;

  return (
    <ol className="flex list-none flex-col pt-5">
      {events.map((event, index) => {
        const last = index === events.length - 1;

        return (
          <li
            className="flex gap-3.5"
            data-testid="timeline-event"
            key={event.id}
          >
            <div className="flex w-3.5 flex-none flex-col items-center">
              <span className="mt-1.5 h-3 w-3 rounded-full border-2 border-ok-soft bg-ok" />
              {last ? null : <span className="mt-1 w-px flex-1 bg-border" />}
            </div>
            <div className="min-w-0 flex-1 pb-5">
              <div className="flex items-baseline justify-between gap-2.5">
                <h3 className="font-serif text-card-title leading-snug text-foreground">
                  {event.kind}
                </h3>
                <span className={`${dsMono} flex-none`}>
                  {STAMP_FORMAT.format(new Date(event.at))}
                </span>
              </div>
              {event.summary === null ? null : (
                <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                  {event.summary}
                </p>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
