import type { ApplicationSummary } from "@overture/shared";

import { trackerCopy } from "../lib/tracker-copy.ts";
import type { TrackerLaneKey } from "../lib/tracker-lanes.ts";
import { TrackerList } from "./tracker-list.tsx";
import { Button } from "./ui/button.tsx";

/**
 * The List view (Overture `tracker-list.tsx` section of `routes/board.tsx`, `0f52307d`): the filter buttons, then the
 * table.
 * @param props The lane counts, the active filter, the lanes shown, the rows and the callbacks.
 * @returns The list view.
 */
export function TrackerListView(props: {
  applications: readonly ApplicationSummary[];
  counts: Record<TrackerLaneKey, readonly ApplicationSummary[]>;
  filter: TrackerLaneKey | "all";
  lanes: readonly { key: TrackerLaneKey; label: string }[];
  onFilter: (key: TrackerLaneKey | "all") => void;
  onOpen: (id: string) => void;
  selectedId: string | null;
}) {
  const { applications, counts, filter, lanes, onFilter, onOpen, selectedId } =
    props;

  const total = lanes.reduce((sum, lane) => sum + counts[lane.key].length, 0);

  return (
    <div className="mt-3 flex min-h-0 flex-1 flex-col">
      <fieldset
        aria-label={trackerCopy.stagesLabel}
        className="m-0 flex min-w-0 shrink-0 flex-wrap gap-2 border-0 p-0"
      >
        {(["all", ...lanes.map((lane) => lane.key)] as const).map((key) => {
          const selected = filter === key;
          const count = key === "all" ? total : counts[key].length;

          const label =
            key === "all"
              ? trackerCopy.list.all
              : (lanes.find((lane) => lane.key === key)?.label ?? key);

          return (
            <Button
              ariaPressed={selected}
              className="flex-none"
              key={key}
              onClick={() => {
                onFilter(key);
              }}
              size="sm"
              variant={selected ? "primary" : "outline"}
            >
              <span>{label}</span>
              <span className="text-xs opacity-75 tabular-nums">{count}</span>
            </Button>
          );
        })}
      </fieldset>

      <TrackerList
        applications={applications}
        onOpen={onOpen}
        selectedId={selectedId}
      />
    </div>
  );
}
