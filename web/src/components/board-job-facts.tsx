import type { ApplicationDetail } from "@overture/shared";

import { trackerCopy } from "../lib/tracker-copy.ts";

/**
 * The job facts under the sheet title (Overture `board-job-facts.tsx`, `0f52307d`): location, match, and the
 * posting link. Salary and work mode are not in the desktop engine, so they are not shown.
 * @param props The application detail.
 * @param props.detail The application the sheet shows.
 * @returns A definition list of the facts.
 */
export function BoardJobFacts({ detail }: { detail: ApplicationDetail }) {
  return (
    <dl className="mt-5 grid grid-cols-[auto_1fr] gap-x-6 gap-y-3 text-sm">
      <dt className="text-muted-foreground">{trackerCopy.job.location}</dt>
      <dd className="text-foreground">
        {detail.place ?? trackerCopy.locationFallback}
      </dd>
      <dt className="text-muted-foreground">{trackerCopy.job.match}</dt>
      <dd className="font-semibold tabular-nums text-foreground">
        {detail.score === null ? "—" : trackerCopy.matchShort(detail.score)}
      </dd>
      <dt className="text-muted-foreground">{trackerCopy.job.posting}</dt>
      <dd>
        <a
          className="font-medium text-foreground underline underline-offset-4"
          href={detail.applyUrl}
          rel="noreferrer"
          target="_blank"
        >
          {trackerCopy.job.openPosting}
        </a>
      </dd>
    </dl>
  );
}
