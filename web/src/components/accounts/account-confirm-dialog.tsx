import type { WaitingAccountRow } from "../../lib/accounts.ts";
import { AccountConfirmDialogPanel } from "./account-confirm-dialog-panel.tsx";

/**
 * The confirmation before an account is created (`docs/design/workday-sf-accounts.md` §4.1). The confirm button stays
 * disabled until the terms box is ticked for this job; the box starts unticked every time the dialog opens.
 *
 * @param props The row the person chose, whether a request is in flight, and the cancel and confirm callbacks.
 * @param props.busy Whether the create request is in flight.
 * @param props.onCancel Closes the dialog without creating anything.
 * @param props.onConfirm Starts the account creation for the row.
 * @param props.row The job the person chose, or null while the dialog is closed.
 * @returns The native modal dialog, or nothing while it is closed.
 */
export function AccountConfirmDialog({
  busy,
  onCancel,
  onConfirm,
  row,
}: {
  busy: boolean;
  onCancel: () => void;
  onConfirm: (row: WaitingAccountRow) => void;
  row: WaitingAccountRow | null;
}) {
  if (row === null) {
    return null;
  }

  return (
    <AccountConfirmDialogPanel
      busy={busy}
      key={row.applicationId}
      onCancel={onCancel}
      onConfirm={onConfirm}
      row={row}
    />
  );
}
