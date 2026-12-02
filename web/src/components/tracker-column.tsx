import { ChevronDown, ChevronUp } from "lucide-react";
import { useState } from "react";

import type { ApplicationSummary } from "@overture/shared";

import { trackerCopy } from "../lib/tracker-copy.ts";
import type { TrackerLaneKey } from "../lib/tracker-lanes.ts";
import { TrackerCard } from "./tracker-card.tsx";
import { Button } from "./ui/button.tsx";
import { dsEyebrow, dsMono } from "./ui/ds.ts";

const INITIAL_VISIBLE = 12;
const PAGE_STEP = 12;

/**
 * One Tracker lane (Overture `tracker-column.tsx`, `0f52307d`): a dot, the label, the count, and the cards in a
 * bounded scroll region on desktop. Overture's drop target is left out with its drag.
 * @param props The lane, its cards and the selected id.
 * @returns The lane.
 */
export function TrackerColumn(props: {
  ageById: ReadonlyMap<string, number>;
  cards: readonly ApplicationSummary[];
  dotClass: string;
  label: string;
  lane: TrackerLaneKey;
  onOpen: (id: string) => void;
  selectedId: string | null;
}) {
  const { ageById, cards, dotClass, label, lane, onOpen, selectedId } = props;
  const [visibleCount, setVisibleCount] = useState(INITIAL_VISIBLE);

  const visibleCards = cards.slice(0, visibleCount);

  const remaining = Math.max(0, cards.length - visibleCards.length);

  const expanded =
    visibleCount > INITIAL_VISIBLE && cards.length > INITIAL_VISIBLE;

  return (
    <section
      aria-label={label}
      className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-sidebar/40"
      data-stage={lane}
      data-testid={`tracker-lane-${lane}`}
    >
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/70 px-3 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <span
            aria-hidden="true"
            className={`h-2 w-2 shrink-0 rounded-full ${dotClass}`}
          />
          <h2 className={`${dsEyebrow} truncate text-foreground`}>{label}</h2>
          <span className={dsMono}>{cards.length}</span>
        </div>
      </div>

      <div className="min-h-0 flex-1 lg:overflow-y-auto" data-scroll-region>
        <div className="flex flex-col gap-2 p-2">
          {visibleCards.map((application) => (
            <TrackerCard
              ageDays={ageById.get(application.id) ?? 0}
              application={application}
              key={application.id}
              onOpen={onOpen}
              selected={selectedId === application.id}
            />
          ))}

          {cards.length === 0 ? (
            <div className="flex min-h-28 flex-1 items-center justify-center rounded-md border border-dashed border-border px-3 py-6 text-center text-xs text-muted-foreground">
              {trackerCopy.emptyLane}
            </div>
          ) : null}

          {remaining > 0 ? (
            <Button
              className="w-full justify-center gap-1.5 text-muted-foreground hover:text-foreground"
              onClick={() => {
                setVisibleCount((current) => current + PAGE_STEP);
              }}
              size="sm"
              variant="ghost"
            >
              <span>{trackerCopy.showMore(remaining)}</span>
              <ChevronDown aria-hidden="true" size={15} />
            </Button>
          ) : null}

          {remaining === 0 && expanded ? (
            <Button
              className="w-full justify-center gap-1.5 text-muted-foreground hover:text-foreground"
              onClick={() => {
                setVisibleCount(INITIAL_VISIBLE);
              }}
              size="sm"
              variant="ghost"
            >
              <span>{trackerCopy.showLess}</span>
              <ChevronUp aria-hidden="true" size={15} />
            </Button>
          ) : null}
        </div>
      </div>
    </section>
  );
}
