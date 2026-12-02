import { PhoneApplicationDetailSchema } from "@overture/shared/api";
import { useParams } from "react-router";

import { phoneCopy } from "./copy.ts";
import { usePhoneRead } from "./phone-data.ts";
import { formatWhen } from "./format.ts";
import { ReadState } from "./read-state.tsx";

/**
 * One application's read-only timeline (`docs/SPEC.md` §13). The phone view carries no answer values and no documents.
 * @returns The screen.
 */
export function ApplicationScreen() {
  const { id = "" } = useParams();

  const query = usePhoneRead(
    `/api/v1/applications/${encodeURIComponent(id)}`,
    PhoneApplicationDetailSchema,
  );

  const handleRetry = query.retry;

  return (
    <div className="flex flex-col gap-4">
      <ReadState
        isPending={query.isPending}
        view={query.data}
        onRetry={handleRetry}
      >
        {(detail) => (
          <>
            <header className="flex flex-col gap-1">
              <h1 className="text-page-title font-semibold">{detail.title}</h1>
              <p className="text-sm text-muted-foreground">
                {detail.company}
                {detail.place === null ? "" : ` · ${detail.place}`}
              </p>
              <p className="text-sm">
                {`${phoneCopy.detail.status}: ${detail.state.replaceAll("_", " ")}`}
              </p>
            </header>
            <section
              aria-labelledby="timeline-title"
              className="flex flex-col gap-3"
            >
              <h2
                id="timeline-title"
                className="text-eyebrow uppercase tracking-wide"
              >
                {phoneCopy.detail.timeline}
              </h2>
              {detail.timeline.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {phoneCopy.detail.empty}
                </p>
              ) : (
                <ol className="flex flex-col gap-3 border-l border-border pl-4">
                  {detail.timeline.map((event) => (
                    <li key={event.id}>
                      <p className="text-sm font-medium">
                        {event.summary ?? event.kind.replaceAll("_", " ")}
                      </p>
                      <time
                        className="text-xs text-muted-foreground"
                        dateTime={event.at}
                      >
                        {formatWhen(event.at)}
                      </time>
                    </li>
                  ))}
                </ol>
              )}
            </section>
            <p className="text-xs text-muted-foreground">
              {phoneCopy.detail.readOnly}
            </p>
          </>
        )}
      </ReadState>
    </div>
  );
}
