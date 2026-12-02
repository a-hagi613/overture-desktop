import type { MatchRow } from "@overture/shared";

import { copy } from "../lib/copy.ts";

/**
 * The Breakdown cell: the four sub-scores behind the total, in the scorer's order. Overture's reasons sentences are
 * not stored on the desktop, so the breakdown takes their place. A card scored before the breakdown was stored shows
 * no breakdown rather than a guess.
 *
 * @param props The match row whose breakdown is shown.
 * @param props.row The match row whose breakdown is shown.
 * @returns The four sub-scores, or a short note when none are stored.
 */
export function MatchBreakdown({ row }: { row: MatchRow }) {
  if (row.breakdown === null) {
    return (
      <span className="text-xs text-muted-foreground">
        {row.score === null ? copy.matches.scoring : copy.matches.breakdownNone}
      </span>
    );
  }

  const labels = copy.matches.breakdownLabels;

  const parts = [
    { key: "roleFit", label: labels.roleFit, value: row.breakdown.roleFit },
    { key: "skills", label: labels.skills, value: row.breakdown.skills },
    { key: "level", label: labels.level, value: row.breakdown.level },
    {
      key: "logistics",
      label: labels.logistics,
      value: row.breakdown.logistics,
    },
  ] as const;

  return (
    <ul className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs tabular-nums text-muted-foreground">
      {parts.map((part) => (
        <li className="flex items-center justify-between gap-2" key={part.key}>
          <span className="whitespace-nowrap">{part.label}</span>
          <span className="font-medium text-foreground">
            {String(part.value)}
          </span>
        </li>
      ))}
    </ul>
  );
}
