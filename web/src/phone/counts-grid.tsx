import type { TodaySummary } from "@overture/shared/api";
import { Link } from "react-router";

import { phoneCopy } from "./copy.ts";

/** The four counts the Today screen shows, in order. */
const COUNTS = [
  { key: "ready", label: phoneCopy.today.ready },
  { key: "needsYou", label: phoneCopy.today.needsYou },
  { key: "submittedToday", label: phoneCopy.today.submittedToday },
  { key: "confirmedToday", label: phoneCopy.today.confirmedToday },
] as const;

/**
 * The four Today counts. The Needs you label opens the Needs you list; the metric itself stays plain, so the big
 * number never looks like a field or a second control.
 * @param props The summary to show.
 * @param props.summary The desktop's Today summary.
 * @returns The counts list.
 */
export function CountsGrid({ summary }: { summary: TodaySummary }) {
  return (
    <dl className="mt-3 grid grid-cols-2 gap-4">
      {COUNTS.map(({ key, label }) => (
        <div key={key}>
          <dt className="text-sm text-muted-foreground">
            {key === "needsYou" ? (
              <Link
                aria-label={`${label}: ${String(summary[key])}`}
                className="inline-flex min-h-11 items-center rounded-sm underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground"
                to="/needs-you"
              >
                {label}
              </Link>
            ) : (
              label
            )}
          </dt>
          <dd className="text-metric font-semibold tabular-nums">
            {summary[key]}
          </dd>
        </div>
      ))}
    </dl>
  );
}
