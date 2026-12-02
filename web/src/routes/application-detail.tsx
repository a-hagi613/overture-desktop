import { Link, useParams } from "react-router";

import { LiveViewPanel } from "../components/live-view/live-view-panel.tsx";
import { LoadingNote } from "../components/onboarding/loading-note.tsx";
import { reviewCopy } from "../lib/review-copy.ts";
import { useApplicationDetail } from "../lib/review-queries.ts";

/**
 * One application: its timeline from `events`, its dossier once submitted, and the view-only Live panel (§17, §10.6).
 * @returns The detail screen.
 */
export function ApplicationDetailRoute() {
  const { id } = useParams();
  const detail = useApplicationDetail(id);

  if (detail.isPending) {
    return <LoadingNote label={reviewCopy.common.loading} />;
  }

  if (detail.isError) {
    return (
      <p className="text-sm text-need" role="alert">
        {reviewCopy.detail.loadFailed}
      </p>
    );
  }

  const dossier = detail.data.documents.find(
    (document) => document.kind === "dossier",
  );

  return (
    <div className="space-y-6">
      <Link
        className="text-sm text-muted-foreground underline-offset-4 hover:underline"
        to="/board"
      >
        {reviewCopy.detail.back}
      </Link>
      <header>
        <p className="text-sm text-muted-foreground">{detail.data.company}</p>
        <h1 className="font-serif text-[44px] leading-tight">
          {detail.data.title}
        </h1>
        <p className="text-sm text-muted-foreground">{detail.data.state}</p>
      </header>

      <section aria-labelledby="timeline-title" className="space-y-2">
        <h2 className="text-sm font-medium" id="timeline-title">
          {reviewCopy.detail.timeline}
        </h2>
        {detail.data.timeline.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {reviewCopy.detail.timelineEmpty}
          </p>
        ) : (
          <ol className="space-y-2">
            {detail.data.timeline.map((event) => (
              <li
                className="rounded-md border border-border p-3 text-sm"
                data-testid="timeline-event"
                key={event.id}
              >
                <time
                  className="text-xs text-muted-foreground"
                  dateTime={event.at}
                >
                  {event.at}
                </time>
                <p>{event.kind}</p>
                {event.summary === null ? null : (
                  <p className="text-muted-foreground">{event.summary}</p>
                )}
              </li>
            ))}
          </ol>
        )}
      </section>

      <section aria-labelledby="dossier-title" className="space-y-2">
        <h2 className="text-sm font-medium" id="dossier-title">
          {reviewCopy.detail.dossier}
        </h2>
        {dossier === undefined ? (
          <p className="text-sm text-muted-foreground">
            {reviewCopy.detail.dossierNone}
          </p>
        ) : (
          <p className="whitespace-pre-wrap text-sm">{dossier.body}</p>
        )}
      </section>

      <LiveViewPanel applicationId={detail.data.id} />
    </div>
  );
}
