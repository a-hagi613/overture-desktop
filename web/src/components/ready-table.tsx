import { reviewCopy } from "../lib/review-copy.ts";
import { ReadyTableRow } from "./ready-table-row.tsx";
import type { ReadyRowCard } from "./ready-table-row.tsx";
import { Card } from "./ui/card.tsx";
import { dsEyebrow, dsMono } from "./ui/ds.ts";

/**
 * The approval table of every Ready application, with the column headings and the shortcut footer (Overture
 * `ready-table.tsx`, `0f52307d`).
 * @param props Table state and row callbacks.
 * @param props.activeId The application open in the inspection drawer, or null.
 * @param props.cards The Ready applications, in the engine's order.
 * @param props.onApprove Invoked when Approve is clicked on a row.
 * @param props.onInspect Invoked when a row is inspected.
 * @param props.onSkip Invoked when Skip is clicked on a row.
 * @returns The table.
 */
export function ReadyTable({
  activeId,
  cards,
  onApprove,
  onInspect,
  onSkip,
}: {
  activeId: string | null;
  cards: readonly ReadyRowCard[];
  onApprove: (card: ReadyRowCard) => void;
  onInspect: (card: ReadyRowCard) => void;
  onSkip: (card: ReadyRowCard) => void;
}) {
  const copy = reviewCopy.ready;

  return (
    <Card className="mt-3 flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="hidden border-b border-border bg-sidebar/40 px-5 py-2.5 lg:flex lg:items-center lg:gap-4">
        <span className={`${dsEyebrow} lg:min-w-0 lg:flex-1`}>
          {copy.table.applicationCol}
        </span>
        <span className={`${dsEyebrow} lg:w-24 lg:shrink-0 xl:w-28`}>
          {copy.table.matchCol}
        </span>
        <span className={`${dsEyebrow} lg:w-44 lg:shrink-0 xl:w-48`}>
          {copy.table.preparedCol}
        </span>
        <span className={`${dsEyebrow} text-right lg:w-60 lg:shrink-0`}>
          {copy.table.actionsCol}
        </span>
      </div>

      <div className="relative min-h-0 flex-1">
        <div
          className="divide-y divide-border lg:absolute lg:inset-0 lg:overflow-y-auto"
          data-scroll-region
        >
          {cards.map((card) => (
            <ReadyTableRow
              active={card.summary.id === activeId}
              card={card}
              key={card.summary.id}
              onApprove={onApprove}
              onInspect={onInspect}
              onSkip={onSkip}
            />
          ))}
        </div>
      </div>

      <div className="hidden shrink-0 items-center justify-between gap-3 border-t border-border bg-sidebar/30 px-5 py-2 text-xs text-muted-foreground lg:flex">
        <span>{copy.table.footerHint}</span>
        <span className={dsMono}>{copy.shortcuts}</span>
      </div>
    </Card>
  );
}
