import { Link } from "react-router";

import type { ApplicationSummary } from "@overture/shared";

import { reviewCopy } from "../../lib/review-copy.ts";
import { reasonLabel } from "../../lib/needs-you.ts";

export interface BoardLaneColumn {
  key:
    "ready" | "approved" | "submitting" | "submitted" | "needs_you" | "closed";
  label: string;
}

export interface BoardLaneProps {
  column: BoardLaneColumn;
  cards: readonly ApplicationSummary[];
}

/**
 * One board lane (`docs/SPEC.md` §9).
 * @param props The column and the applications that belong to it.
 * @param props.column The lane's key and label.
 * @param props.cards The applications in the lane, in the engine's order.
 * @returns The lane.
 */
export function BoardLane({ column, cards }: BoardLaneProps) {
  return (
    <section
      aria-labelledby={`column-${column.key}`}
      className="space-y-3 rounded-xl border border-border bg-card p-3"
      data-testid={`column-${column.key}`}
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
}
