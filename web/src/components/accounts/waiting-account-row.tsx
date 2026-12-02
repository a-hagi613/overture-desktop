import { Link } from "react-router";

import { copy } from "../../lib/copy.ts";
import type { AccountFailure, WaitingAccountRow } from "../../lib/accounts.ts";
import { reasonLabel } from "../../lib/needs-you.ts";
import { Badge } from "../ui/badge.tsx";
import { Button } from "../ui/button.tsx";
import { buttonVariants } from "../ui/button-variants.ts";

/** The calm line each refusal shows on its row. */
const FAILURE_MESSAGE: Readonly<Record<AccountFailure, string>> = {
  rate_limited: copy.accounts.rateLimited,
  exists: copy.accounts.exists,
  in_flight: copy.accounts.inFlight,
  not_discovered: copy.accounts.notDiscovered,
  email_missing: copy.accounts.emailMissing,
  terms_not_accepted: copy.accounts.termsRequired,
  failed: copy.accounts.failed,
};

/**
 * One job in the "Waiting for an account" panel: the posting, the account it needs, and what happens next.
 * @param props The row, its last failure, and the action callback.
 * @param props.failure The outcome of the last create request for this row, if it failed.
 * @param props.onCreate Opens the confirmation dialog for this row.
 * @param props.row The row the panel shows.
 * @returns The row.
 */
export function WaitingAccountRowItem({
  failure,
  onCreate,
  row,
}: {
  failure: AccountFailure | null;
  onCreate: (row: WaitingAccountRow) => void;
  row: WaitingAccountRow;
}) {
  const liveViewPath = `/applications/${encodeURIComponent(row.applicationId)}`;

  return (
    <div
      className="grid gap-3 py-4 md:grid-cols-[minmax(0,1fr)_auto] md:items-center"
      data-testid="waiting-account-row"
    >
      <div className="min-w-0 space-y-1">
        <p className="text-sm text-muted-foreground">{row.company}</p>
        <p className="text-sm font-medium">{row.title}</p>
        <p className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
          {row.place === null ? null : <span>{row.place}</span>}
          <a
            className="underline underline-offset-4"
            href={row.postingUrl}
            rel="noopener noreferrer"
            target="_blank"
          >
            {copy.accounts.viewPosting}
          </a>
        </p>
        <p className="text-xs text-muted-foreground">
          {copy.accounts.needsAccount(row.employer)}
          {row.email === null
            ? null
            : ` · ${copy.accounts.emailUsed(row.email)}`}
        </p>
        {row.email === null ? (
          <p className="text-xs text-muted-foreground">
            {copy.accounts.noEmail}
          </p>
        ) : null}
        {failure === null ? null : (
          <p className="text-xs text-need" role="alert">
            {FAILURE_MESSAGE[failure]}
          </p>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2 md:justify-end">
        {row.state === "none" ? (
          <Button
            disabled={row.email === null}
            onClick={() => {
              onCreate(row);
            }}
            size="default"
            variant="primary"
          >
            {copy.accounts.createAction}
          </Button>
        ) : null}

        {row.state === "creating" ? (
          <output className="flex items-center gap-2 text-sm">
            <Badge variant="signal">{copy.accounts.creating}</Badge>
          </output>
        ) : null}

        {row.state === "needs_person" ? (
          <div className="flex flex-col items-start gap-1 md:items-end">
            <Badge variant="need">
              {copy.accounts.needsPerson(
                row.reason === null
                  ? copy.accounts.needsPersonHandoff
                  : reasonLabel(row.reason),
              )}
            </Badge>
            <Link
              className={buttonVariants({
                variant: "outline",
                size: "default",
              })}
              to={liveViewPath}
            >
              {copy.accounts.openLiveView}
            </Link>
          </div>
        ) : null}

        {row.state === "exists" ? (
          <div className="flex flex-col items-start gap-1 md:items-end">
            <p className="text-sm">{copy.accounts.exists}</p>
            <Link
              className={buttonVariants({
                variant: "outline",
                size: "default",
              })}
              to={liveViewPath}
            >
              {copy.accounts.signInInstead}
            </Link>
          </div>
        ) : null}
      </div>
    </div>
  );
}
