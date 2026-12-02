import type { DashboardResponse } from "@overture/shared";

import { copy } from "../lib/copy.ts";
import { Badge } from "./ui/badge.tsx";
import { Card } from "./ui/card.tsx";
import { dsCardTitle, dsMono } from "./ui/ds.ts";

/**
 * The status detail under the sending title: why nothing is sending, or the usual window note while it runs.
 * @param home The dashboard's sending block and setup state.
 * @returns The one-line status.
 */
function statusDetailFor(home: DashboardResponse) {
  const { pauseReason, running } = home.sending;

  if (running) {
    return copy.home.control.windowNote;
  }

  if (pauseReason === null) {
    return copy.home.control.pausedDetail;
  }

  return copy.home.pauseReasons[pauseReason].copy;
}

/**
 * The Application sending card: whether the engine is sending, why it stops if it is not, and today's count against
 * the daily cap. Overture's Pause button is not here yet: the engine has no pause route on the desktop, so the card
 * shows the state without a control, and never invents one.
 *
 * @param props The dashboard answer.
 * @param props.home The dashboard answer the card reads.
 * @returns The sending card.
 */
export function HomeControlBand({ home }: { home: DashboardResponse }) {
  const { running } = home.sending;
  const { dailyCap, sent } = home.today;

  const pct =
    dailyCap === null ? 0 : Math.min(100, Math.round((sent / dailyCap) * 100));

  return (
    <Card
      ariaLabelledBy="home-control-title"
      className="flex h-full flex-col justify-between gap-2.5 overflow-hidden p-3.5 sm:p-4"
      testId="home-control"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span
              aria-hidden="true"
              className={`h-2 w-2 shrink-0 rounded-full ${
                running ? "bg-ok animate-hint-pulse" : "bg-signal"
              }`}
            />
            <h2 className={dsCardTitle} id="home-control-title">
              {running
                ? copy.home.control.runningTitle
                : copy.home.control.pausedTitle}
            </h2>
            <Badge variant={running ? "ok" : "signal"}>
              {running ? copy.home.running : copy.home.paused}
            </Badge>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            {statusDetailFor(home)}
          </p>
        </div>
      </div>

      <div className="flex items-center gap-3 border-t border-border pt-2.5">
        {dailyCap === null ? null : (
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
            <div
              className={`h-full rounded-full transition-[width] ${running ? "bg-ok" : "bg-signal"}`}
              style={{ width: `${String(pct)}%` }}
            />
          </div>
        )}
        <span className={`${dsMono} shrink-0 text-foreground`}>
          {dailyCap === null
            ? copy.home.control.dailyCount(sent)
            : copy.home.control.dailyProgress(sent, dailyCap)}
        </span>
      </div>
    </Card>
  );
}
