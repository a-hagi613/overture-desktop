import { Check, ChevronLeft, ChevronRight, Pencil, X } from "lucide-react";

import type { ApplicationSummary } from "@overture/shared";

import type { ReviewAnswer } from "../lib/review-card.ts";
import { reviewCopy } from "../lib/review-copy.ts";
import { readyCompanyLine, readyProseStatus } from "../lib/ready-view.ts";
import type { ReadySections } from "../lib/ready-view.ts";
import { CompanyAvatar } from "./company-avatar.tsx";
import { ReadyAnswersPanel } from "./ready-answers-panel.tsx";
import { Badge } from "./ui/badge.tsx";
import { Button } from "./ui/button.tsx";
import { dsCardTitle, dsMono } from "./ui/ds.ts";
import { SlideOverDrawer } from "./ui/slide-over-drawer.tsx";

/** The application the drawer shows, with its sections once the detail has loaded. */
export interface ReadyDrawerCard {
  answers: readonly ReviewAnswer[];
  approvable: boolean;
  sections: ReadySections | null;
  summary: ApplicationSummary;
}

/**
 * The slide-over inspection drawer: the prepared answers of one Ready application, Prev and Next across the list, and
 * Approve, Edit and Skip (Overture `ready-inspect-drawer.tsx`, `0f52307d`). Skip is a reject with a reason; see the PR.
 * @param props The open card, its position and the callbacks.
 * @param props.card The card to show, or null when the drawer is closed.
 * @param props.count How many Ready applications there are.
 * @param props.draft The inline edit draft.
 * @param props.editing The field being edited, or null.
 * @param props.expanded Whether the saved answers overflow is open.
 * @param props.index The card's position in the list, from zero.
 * @param props.onApprove Invoked when Approve is pressed.
 * @param props.onCancelEdit Invoked when editing is cancelled.
 * @param props.onChangeDraft Invoked as the draft changes.
 * @param props.onClose Invoked when the drawer closes.
 * @param props.onEdit Invoked to edit an answer.
 * @param props.onEditFirst Invoked to edit the first editable answer.
 * @param props.onNext Invoked for the next card.
 * @param props.onPrev Invoked for the previous card.
 * @param props.onSave Invoked to save an edited answer.
 * @param props.onSkip Invoked when Skip is pressed.
 * @param props.onToggle Invoked by the saved-answers overflow toggle.
 * @param props.saving Whether a save is in flight.
 * @returns The drawer.
 */
export function ReadyInspectDrawer(props: {
  card: ReadyDrawerCard | null;
  count: number;
  draft: string;
  editing: string | null;
  expanded: boolean;
  index: number;
  onApprove: () => void;
  onCancelEdit: () => void;
  onChangeDraft: (value: string) => void;
  onClose: () => void;
  onEdit: (answer: ReviewAnswer) => void;
  onEditFirst: () => void;
  onNext: () => void;
  onPrev: () => void;
  onSave: (answer: ReviewAnswer) => void;
  onSkip: () => void;
  onToggle: () => void;
  saving: boolean;
}) {
  const copy = reviewCopy.ready;
  const { card, count, index, onClose } = props;

  if (card === null) {
    return null;
  }

  const { summary, sections } = card;
  const status = readyProseStatus(sections);

  const header = (
    <div>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <span className={dsMono}>
            {copy.carousel.position(index + 1, count)}
          </span>
          <Button
            ariaLabel={copy.carousel.previousAria}
            className="h-7 w-7 max-md:h-11 max-md:w-11"
            disabled={count <= 1}
            onClick={props.onPrev}
            size="icon"
            variant="outline"
          >
            <ChevronLeft aria-hidden="true" size={14} />
          </Button>
          <Button
            ariaLabel={copy.carousel.nextAria}
            className="h-7 w-7 max-md:h-11 max-md:w-11"
            disabled={count <= 1}
            onClick={props.onNext}
            size="icon"
            variant="outline"
          >
            <ChevronRight aria-hidden="true" size={14} />
          </Button>
        </div>
        <Button
          ariaLabel={reviewCopy.ready.closeAria}
          className="h-8 w-8 max-md:h-11 max-md:w-11"
          onClick={onClose}
          size="icon"
          variant="ghost"
        >
          <X aria-hidden="true" size={16} />
        </Button>
      </div>

      <div className="mt-2.5 flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <CompanyAvatar company={summary.company} size="sm" />
          <div className="min-w-0 flex-1">
            <h2 className={dsCardTitle}>{summary.title}</h2>
            <p className="mt-0.5 truncate text-xs text-muted-foreground">
              {readyCompanyLine(summary)}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {summary.score === null ? null : (
            <Badge className="tabular-nums" variant="signal">
              {copy.matchPercent(summary.score)}
            </Badge>
          )}
          {status === null ? null : (
            <Badge variant={status.variant}>{status.label}</Badge>
          )}
        </div>
      </div>
    </div>
  );

  const footer =
    sections === null ? undefined : (
      <div className="flex flex-wrap items-center gap-2">
        <Button
          className="max-md:flex-1"
          disabled={!card.approvable}
          onClick={props.onApprove}
          size="sm"
          variant="primary"
        >
          <Check aria-hidden="true" size={14} />
          <span>{copy.approve}</span>
        </Button>
        <Button onClick={props.onEditFirst} size="sm" variant="secondary">
          <Pencil aria-hidden="true" size={14} />
          <span>{copy.edit}</span>
        </Button>
        <Button onClick={props.onSkip} size="sm" variant="outline">
          <X aria-hidden="true" size={14} />
          <span>{copy.skip}</span>
        </Button>
      </div>
    );

  return (
    <SlideOverDrawer
      description={`${summary.company} · ${summary.title}`}
      footer={footer}
      header={header}
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
      open
      title={copy.drawerAria}
    >
      {sections === null ? (
        <p className="text-sm text-muted-foreground">{copy.noPlan}</p>
      ) : (
        <ReadyAnswersPanel
          answers={card.answers}
          draft={props.draft}
          editing={props.editing}
          expanded={props.expanded}
          onCancelEdit={props.onCancelEdit}
          onChangeDraft={props.onChangeDraft}
          onEdit={props.onEdit}
          onSave={props.onSave}
          onToggle={props.onToggle}
          saving={props.saving}
          sections={sections}
        />
      )}
    </SlideOverDrawer>
  );
}
