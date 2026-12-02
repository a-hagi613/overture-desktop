import { Link } from "react-router";

import type { MatchRow } from "@overture/shared";

import { copy } from "../lib/copy.ts";
import { buttonVariants } from "./ui/button-variants.ts";

/**
 * The Action cell: opens the application a job already has. Overture's Apply button is not here: starting an
 * application from a match needs an engine route the desktop does not have yet, so a job with no application shows
 * nothing rather than a control that does nothing.
 *
 * @param props The match row the action belongs to.
 * @param props.row The match row the action belongs to.
 * @returns The row's action link, or nothing when the job has no application.
 */
export function MatchAction({ row }: { row: MatchRow }) {
  if (row.applicationId === null) {
    return null;
  }

  return (
    <Link
      aria-label={copy.matches.viewApplicationAria(row.title)}
      className={buttonVariants({ size: "sm", variant: "outline" })}
      to={`/applications/${encodeURIComponent(row.applicationId)}`}
    >
      {copy.matches.viewApplication}
    </Link>
  );
}
