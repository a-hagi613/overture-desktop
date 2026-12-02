import { ReadyConfirmDialogPanel } from "./ready-confirm-dialog-panel.tsx";
import type { ReadyConfirmTarget } from "./ready-confirm-dialog-panel.tsx";

export type { ReadyConfirmTarget } from "./ready-confirm-dialog-panel.tsx";

/**
 * Confirmation dialog for approving one prepared application (Overture `ready-confirm-dialog.tsx`, `0f52307d`).
 * @param props The target application, whether an approve is in flight, and the cancel/confirm callbacks.
 * @param props.busy Whether the approval request is in flight.
 * @param props.onCancel Closes the dialog without approving.
 * @param props.onConfirm Approves the application.
 * @param props.target The application waiting for confirmation, or null when closed.
 * @returns The dialog, or nothing while it is closed.
 */
export function ReadyConfirmDialog({
  busy,
  onCancel,
  onConfirm,
  target,
}: {
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  target: ReadyConfirmTarget | null;
}) {
  if (target === null) {
    return null;
  }

  return (
    <ReadyConfirmDialogPanel
      busy={busy}
      onCancel={onCancel}
      onConfirm={onConfirm}
      target={target}
    />
  );
}
