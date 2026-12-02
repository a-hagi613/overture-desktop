import { Button } from "../ui/button.tsx";
import { Card } from "../ui/card.tsx";
import { atsLogoFor } from "../../lib/ats-family.ts";
import { reviewCopy } from "../../lib/review-copy.ts";
import type { ReviewDetail } from "../../lib/p7-api.ts";
import { cardAnswers } from "../../lib/p7-api.ts";
import { canApprove, groupCardSections } from "../../lib/review-card.ts";
import { AnswerZone } from "./answer-zone.tsx";
import { AtsLogo } from "./ats-logos.tsx";
import type { AnswerEdit } from "./edit-form.tsx";
import { EditForm } from "./edit-form.tsx";

function documentLabel(
  kind: ReviewDetail["documents"][number]["kind"],
): string {
  if (kind === "cover_letter") {
    return reviewCopy.review.writing;
  }

  if (kind === "why_us") {
    return reviewCopy.review.whyUs;
  }

  return reviewCopy.review.dossierLabel;
}

export interface ReviewCardProps {
  detail: ReviewDetail;
  position: { index: number; total: number };
  busy: boolean;
  editing: boolean;
  error: string | null;
  onEditingChange: (editing: boolean) => void;
  onApprove: () => void;
  onReject: () => void;
  onLater: () => void;
  onSaveEdits: (edits: AnswerEdit[]) => void;
}

/**
 * One review card (`docs/SPEC.md` §9). Approve is disabled while any required answer is empty; the engine
 * re-checks the answers hash on approve, so a stale card is refused rather than approved.
 * @param props The card's content and handlers.
 * @returns The card.
 */
export function ReviewCard(props: ReviewCardProps) {
  const { detail, busy, editing, error, position } = props;
  const answers = cardAnswers(detail);
  const sections = groupCardSections(answers);
  const approvable = canApprove(answers);
  const logo = atsLogoFor(detail.ats);

  return (
    <Card
      ariaLabelledBy="review-title"
      className="space-y-6 p-6"
      testId="review-card"
    >
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-center gap-3">
          <span
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border text-xs"
            data-testid="ats-family"
          >
            {logo === null ? (
              detail.ats.slice(0, 2).toUpperCase()
            ) : (
              <AtsLogo id={logo} />
            )}
          </span>
          <div>
            <p className="text-sm text-muted-foreground">{detail.company}</p>
            <h2
              className="font-serif text-[28px] leading-tight"
              id="review-title"
            >
              {detail.title}
            </h2>
          </div>
        </div>
        <dl className="flex gap-4 text-sm text-muted-foreground">
          {detail.place === null ? null : (
            <div>
              <dt className="sr-only">{reviewCopy.review.placeLabel}</dt>
              <dd>{detail.place}</dd>
            </div>
          )}
          {detail.score === null ? null : (
            <div>
              <dt className="sr-only">{reviewCopy.review.scoreLabel}</dt>
              <dd>{reviewCopy.review.score(detail.score)}</dd>
            </div>
          )}
          <div>
            <dt className="sr-only">{reviewCopy.review.positionLabel}</dt>
            <dd>
              {reviewCopy.review.position(position.index, position.total)}
            </dd>
          </div>
        </dl>
      </header>

      {detail.flags === undefined || detail.flags.length === 0 ? null : (
        <section aria-labelledby="knockout-flags-title" className="space-y-2">
          <h3
            className="text-sm font-medium text-need"
            id="knockout-flags-title"
          >
            {reviewCopy.review.knockout}
          </h3>
          <ul className="space-y-2">
            {detail.flags.map((flag) => (
              <li
                className="rounded-md border border-need p-3 text-sm"
                data-testid="knockout-flag"
                key={`${flag.kind}-${flag.quote}`}
              >
                <p className="text-muted-foreground">
                  {reviewCopy.review.knockoutKinds[flag.kind]}
                </p>
                <p>{flag.reason}</p>
                <blockquote className="mt-1 border-l-2 border-need pl-3 text-muted-foreground">
                  {flag.quote}
                </blockquote>
              </li>
            ))}
          </ul>
        </section>
      )}

      {sections.attention.length === 0 ? null : (
        <AnswerZone
          answers={sections.attention}
          attention
          heading={reviewCopy.review.attention}
        />
      )}

      {sections.key.length === 0 ? null : (
        <AnswerZone answers={sections.key} heading={reviewCopy.review.key} />
      )}

      {detail.documents.map((document) => (
        <details
          className="rounded-md border border-border p-3"
          key={document.kind}
        >
          <summary className="cursor-pointer text-sm font-medium">
            {documentLabel(document.kind)}
          </summary>
          <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed">
            {document.body}
          </p>
        </details>
      ))}

      {sections.rest.length === 0 ? null : (
        <details className="rounded-md border border-border p-3">
          <summary className="cursor-pointer text-sm font-medium">
            {reviewCopy.review.rest}{" "}
            {reviewCopy.review.restCount(sections.rest.length)}
          </summary>
          <div className="mt-3">
            <AnswerZone answers={sections.rest} heading="" />
          </div>
        </details>
      )}

      {editing ? (
        <EditForm
          answers={answers}
          busy={busy}
          onCancel={() => props.onEditingChange(false)}
          onSave={(edits) => {
            props.onSaveEdits(edits);
            props.onEditingChange(false);
          }}
        />
      ) : null}

      {error === null ? null : (
        <p className="text-sm text-need" role="alert">
          {error}
        </p>
      )}

      <footer className="flex flex-wrap items-center gap-3">
        <Button
          ariaBusy={busy}
          disabled={busy || !approvable}
          onClick={props.onApprove}
          testId="approve"
          variant="primary"
        >
          {busy ? reviewCopy.review.approving : reviewCopy.review.approve}
        </Button>
        {approvable ? null : (
          <p className="text-sm text-muted-foreground">
            {reviewCopy.review.approveBlocked}
          </p>
        )}
        <Button
          disabled={editing}
          onClick={() => props.onEditingChange(true)}
          testId="edit"
          variant="outline"
        >
          {reviewCopy.review.edit}
        </Button>
        <Button onClick={props.onReject} testId="reject" variant="outline">
          {reviewCopy.review.reject}
        </Button>
        <Button onClick={props.onLater} testId="later" variant="ghost">
          {reviewCopy.review.later}
        </Button>
      </footer>
    </Card>
  );
}
