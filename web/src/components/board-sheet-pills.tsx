import type { ApplicationDetail } from "@overture/shared";

import { cardPillFor } from "../lib/tracker-lanes.ts";
import { Badge } from "./ui/badge.tsx";

/**
 * The sheet's status pills (Overture `board-sheet-pills.tsx`, `0f52307d`): the card's pill, and "Sent" once the
 * application was submitted.
 * @param props The application detail.
 * @param props.detail The application the sheet shows.
 * @returns The pills row.
 */
export function BoardSheetPills({ detail }: { detail: ApplicationDetail }) {
  const pill = cardPillFor(detail);

  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <Badge variant={pill.variant}>{pill.label}</Badge>
    </div>
  );
}
