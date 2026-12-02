import { X } from "lucide-react";
import { useId, useRef, useState } from "react";
import { Link } from "react-router";

import { copy } from "../../lib/copy.ts";
import { useModalSheet } from "../../lib/use-modal-sheet.ts";
import type { WaitingAccountRow } from "../../lib/accounts.ts";
import { Button } from "../ui/button.tsx";
import { buttonVariants } from "../ui/button-variants.ts";
import { dsBody, dsCardTitle } from "../ui/ds.ts";

/**
 * The open confirmation as a native modal `<dialog>` (Overture `ready-confirm-dialog-panel.tsx`, `0f52307d`).
 * @param props The row, whether a request is in flight, and the cancel and confirm callbacks.
 * @param props.busy Whether the create request is in flight.
 * @param props.onCancel Closes the dialog without creating anything.
 * @param props.onConfirm Starts the account creation for the row.
 * @param props.row The job the person chose.
 * @returns The dialog.
 */
export function AccountConfirmDialogPanel({
  busy,
  onCancel,
  onConfirm,
  row,
}: {
  busy: boolean;
  onCancel: () => void;
  onConfirm: (row: WaitingAccountRow) => void;
  row: WaitingAccountRow;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const checkboxId = useId();
  const [accepted, setAccepted] = useState(false);
  const text = copy.accounts.dialog;

  useModalSheet(dialogRef, onCancel, { focusSelector: "[data-confirm-title]" });

  return (
    <dialog
      aria-describedby={descriptionId}
      aria-labelledby={titleId}
      aria-modal="true"
      className="fixed left-1/2 top-1/2 z-50 m-0 w-[min(92vw,440px)] -translate-x-1/2 -translate-y-1/2 rounded-xl border border-border bg-card p-5 text-foreground shadow-lift outline-none"
      data-sheet-backdrop="lift"
      ref={dialogRef}
      tabIndex={-1}
    >
      <div className="flex items-start justify-between gap-3">
        <h2
          className={dsCardTitle}
          data-confirm-title=""
          id={titleId}
          tabIndex={-1}
        >
          {text.title(row.employer)}
        </h2>
        <Button
          ariaLabel={text.close}
          className="h-11 w-11 shrink-0"
          onClick={onCancel}
          size="icon"
          variant="ghost"
        >
          <X aria-hidden="true" size={16} />
        </Button>
      </div>
      <p className="mt-1 text-sm font-medium text-muted-foreground">
        {row.title}
      </p>
      <p className={`${dsBody} mt-2.5`} id={descriptionId}>
        {text.body}
      </p>
      <div className="mt-4 flex items-start gap-2.5">
        <input
          checked={accepted}
          className="mt-1 h-4 w-4 shrink-0 accent-foreground"
          id={checkboxId}
          onChange={(event) => {
            setAccepted(event.currentTarget.checked);
          }}
          type="checkbox"
        />
        <label className="text-sm leading-relaxed" htmlFor={checkboxId}>
          {text.consent(row.employer)}{" "}
          <a
            className="underline underline-offset-4"
            href={row.postingUrl}
            rel="noopener noreferrer"
            target="_blank"
          >
            {text.terms}
          </a>
          {" · "}
          <a
            className="underline underline-offset-4"
            href={row.postingUrl}
            rel="noopener noreferrer"
            target="_blank"
          >
            {text.privacy}
          </a>
        </label>
      </div>
      <div className="mt-5 flex flex-wrap items-center justify-between gap-2.5">
        <Link
          className={buttonVariants({ variant: "ghost", size: "default" })}
          to={`/applications/${encodeURIComponent(row.applicationId)}`}
        >
          {copy.accounts.signInInstead}
        </Link>
        <div className="flex flex-wrap justify-end gap-2.5">
          <Button
            disabled={busy}
            onClick={onCancel}
            size="default"
            variant="outline"
          >
            {text.cancel}
          </Button>
          <Button
            disabled={busy || !accepted}
            onClick={() => {
              if (accepted) {
                onConfirm(row);
              }
            }}
            size="default"
            variant="primary"
          >
            {text.confirm}
          </Button>
        </div>
      </div>
    </dialog>
  );
}
