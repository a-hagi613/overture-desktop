import { useState } from "react";

import { copy } from "../../lib/copy.ts";
import { accountFailureOf } from "../../lib/accounts.ts";
import type { AccountFailure, WaitingAccountRow } from "../../lib/accounts.ts";
import {
  useCreateAccount,
  useWaitingForAccount,
} from "../../lib/accounts-queries.ts";
import { Badge } from "../ui/badge.tsx";
import { PanelHeader } from "../ui/panel-header.tsx";
import { PanelList } from "../ui/panel-list.tsx";
import { dsCard } from "../ui/ds.ts";
import { AccountConfirmDialog } from "./account-confirm-dialog.tsx";
import { WaitingAccountRowItem } from "./waiting-account-row.tsx";

/**
 * The "Waiting for an account" panel above the board (`docs/design/workday-sf-accounts.md` §4.1). It lists the
 * discovered Workday and SuccessFactors jobs whose account is not ready. It is hidden while nothing waits.
 *
 * A create request starts only from the confirmation dialog, after the terms box is ticked and the button is clicked.
 * @returns The panel, or nothing when no job waits for an account.
 */
export function WaitingForAccountPanel() {
  const waiting = useWaitingForAccount();
  const create = useCreateAccount();
  const [target, setTarget] = useState<WaitingAccountRow | null>(null);

  const [failures, setFailures] = useState<Map<string, AccountFailure>>(
    () => new Map(),
  );

  if (!waiting.isSuccess || waiting.data.length === 0) {
    return null;
  }

  const rows = waiting.data;

  return (
    <section
      aria-labelledby="waiting-for-account-title"
      className={`${dsCard} overflow-hidden`}
      data-testid="waiting-for-account"
    >
      <PanelHeader
        badge={
          <Badge variant="secondary">{copy.accounts.count(rows.length)}</Badge>
        }
        subtitle={copy.accounts.intro}
        title={copy.accounts.heading}
        titleId="waiting-for-account-title"
      />
      <PanelList>
        {rows.map((row) => (
          <WaitingAccountRowItem
            failure={failures.get(row.applicationId) ?? null}
            key={row.applicationId}
            onCreate={setTarget}
            row={row}
          />
        ))}
      </PanelList>
      <AccountConfirmDialog
        busy={create.isPending}
        onCancel={() => {
          setTarget(null);
        }}
        onConfirm={(row) => {
          create.mutate(row, {
            onSuccess: () => {
              setTarget(null);
              setFailures((current) => {
                const next = new Map(current);

                next.delete(row.applicationId);

                return next;
              });
            },
            onError: (error) => {
              setTarget(null);
              setFailures((current) =>
                new Map(current).set(
                  row.applicationId,
                  accountFailureOf(error),
                ),
              );
            },
          });
        }}
        row={target}
      />
    </section>
  );
}
