import { Check, X } from "lucide-react";

import type { ApplicationDetail, ApplicationSummary } from "@overture/shared";

import { reviewCopy } from "../lib/review-copy.ts";
import {
  readyAnswerCount,
  readyCompanyLine,
  readyProseStatus,
} from "../lib/ready-view.ts";
import type { ReadySections } from "../lib/ready-view.ts";
import { CompanyAvatar } from "./company-avatar.tsx";
import { Badge } from "./ui/badge.tsx";
import { Button } from "./ui/button.tsx";
import { dsMono } from "./ui/ds.ts";

/** One Ready row: the summary the list holds, plus the detail once it has loaded. */
export interface ReadyRowCard {
  detail: ApplicationDetail | null;
  sections: ReadySections | null;
  summary: ApplicationSummary;
}

/**
 * Single row inside the Ready table: the role and employer, the match score, the prepared answer summary and the
 * Inspect and Approve controls (Overture `ready-table-row.tsx`, `0f52307d`).
 * @param props Row state, the application and the action handlers.
 * @param props.active Whether this row is open in the inspection drawer.
 * @param props.card The application, with its detail once loaded.
 * @param props.onApprove Invoked when Approve is clicked on the row.
 * @param props.onInspect Invoked when the row or Inspect is clicked.
 * @param props.onSkip Invoked when Skip is clicked.
 * @returns The row.
 */
export function ReadyTableRow({
  active,
  card,
  onApprove,
  onInspect,
  onSkip,
}: {
  active: boolean;
  card: ReadyRowCard;
  onApprove: (card: ReadyRowCard) => void;
  onInspect: (card: ReadyRowCard) => void;
  onSkip: (card: ReadyRowCard) => void;
}) {
  const copy = reviewCopy.ready;
  const { summary, detail, sections } = card;
  const status = readyProseStatus(sections);
  const answers = readyAnswerCount(detail);
  const approvable = sections?.emptyRequired === 0;

  return (
    <article
      className={`flex flex-col gap-2.5 px-4 py-3 transition sm:px-5 lg:flex-row lg:items-center lg:gap-4 ${
        active ? "bg-muted/50" : "hover:bg-muted/30"
      }`}
    >
      <div className="min-w-0 lg:flex-1">
        <button
          className="flex min-w-0 w-full cursor-pointer items-center gap-3 rounded-md text-left max-md:min-h-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground"
          onClick={() => {
            onInspect(card);
          }}
          type="button"
        >
          <CompanyAvatar company={summary.company} size="sm" />
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-sm font-semibold text-foreground">
              {summary.title}
            </h2>
            <p className="mt-0.5 truncate text-xs text-muted-foreground">
              {readyCompanyLine(summary)}
            </p>
          </div>
        </button>
      </div>

      <div className="flex items-center gap-2 lg:w-24 lg:shrink-0 xl:w-28">
        {summary.score === null ? null : (
          <Badge className="tabular-nums" variant="signal">
            {copy.matchPercent(summary.score)}
          </Badge>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 lg:w-44 lg:shrink-0 lg:flex-col lg:items-start lg:gap-1 xl:w-48">
        {status === null ? null : (
          <Badge variant={status.variant}>{status.label}</Badge>
        )}
        {answers === null ? (
          <span className="text-xs text-muted-foreground">{copy.noPlan}</span>
        ) : (
          <span className={dsMono}>{copy.table.answersCount(answers)}</span>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1.5 lg:w-60 lg:shrink-0 lg:flex-nowrap lg:justify-end">
        <Button
          ariaLabel={copy.table.inspectAria(summary.company)}
          onClick={() => {
            onInspect(card);
          }}
          size="xs"
          variant="outline"
        >
          {copy.table.inspect}
        </Button>
        <Button
          disabled={!approvable}
          onClick={() => {
            onApprove(card);
          }}
          size="xs"
          variant="primary"
        >
          <Check aria-hidden="true" size={13} />
          <span>{copy.approve}</span>
        </Button>
        <Button
          onClick={() => {
            onSkip(card);
          }}
          size="xs"
          variant="ghost"
        >
          <X aria-hidden="true" size={13} />
          <span>{copy.skip}</span>
        </Button>
      </div>
    </article>
  );
}
