import type { ApplicationSummary } from "@overture/shared";

import { trackerCopy } from "../lib/tracker-copy.ts";
import { TrackerListRow } from "./tracker-list-row.tsx";
import { Card } from "./ui/card.tsx";
import { dsCardTitle, dsEyebrow } from "./ui/ds.ts";

/**
 * The Tracker's List view (Overture `tracker-list.tsx`, `0f52307d`): one table of applications, newest change
 * first, or an empty card.
 * @param props The rows, the open callback and the selected id.
 * @returns The table, or the empty card.
 */
export function TrackerList(props: {
  applications: readonly ApplicationSummary[];
  onOpen: (id: string) => void;
  selectedId: string | null;
}) {
  const { applications, onOpen, selectedId } = props;

  if (applications.length === 0) {
    return (
      <Card className="mt-3 px-5 py-10 text-center">
        <h2 className={dsCardTitle}>{trackerCopy.list.emptyTitle}</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          {trackerCopy.list.emptyBody}
        </p>
      </Card>
    );
  }

  return (
    <Card className="mt-4 flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="hidden border-b border-border bg-sidebar/40 px-5 py-3 lg:flex lg:items-center lg:gap-6">
        <span className={`${dsEyebrow} lg:min-w-0 lg:flex-1`}>
          {trackerCopy.list.applicationCol}
        </span>
        <span className={`${dsEyebrow} lg:w-28 lg:shrink-0`}>
          {trackerCopy.list.matchCol}
        </span>
        <span className={`${dsEyebrow} lg:w-44 lg:shrink-0`}>
          {trackerCopy.list.stageCol}
        </span>
        <span className={`${dsEyebrow} text-right lg:w-36 lg:shrink-0`}>
          {trackerCopy.list.updatedCol}
        </span>
      </div>

      <div className="relative min-h-0 flex-1">
        <ul
          aria-label={trackerCopy.list.label}
          className="m-0 list-none divide-y divide-border p-0 lg:absolute lg:inset-0 lg:overflow-y-auto"
          data-scroll-region
        >
          {applications.map((application) => (
            <TrackerListRow
              application={application}
              key={application.id}
              onOpen={onOpen}
              selected={selectedId === application.id}
            />
          ))}
        </ul>
      </div>
    </Card>
  );
}
