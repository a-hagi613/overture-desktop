import { useEffect, useRef, useState } from "react";

import { reviewCopy } from "../../lib/review-copy.ts";
import { Button } from "../ui/button.tsx";

/**
 * The reason prompt behind Reject (`docs/SPEC.md` §6, §9). The reason is optional and only ever kept on this
 * computer, in the application's timeline; rejecting never relies on it.
 * @param props The busy flag and the handlers.
 * @param props.busy Whether a rejection is already running.
 * @param props.onCancel Closes the prompt without rejecting.
 * @param props.onReject Called with the trimmed reason, empty when the user gave none.
 * @returns The prompt.
 */
export function RejectForm({
  busy,
  onCancel,
  onReject,
}: {
  busy: boolean;
  onCancel: () => void;
  onReject: (reason: string) => void;
}) {
  const [reason, setReason] = useState("");
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    input.current?.focus();
  }, []);

  return (
    <form
      className="space-y-3 rounded-md border border-border p-4"
      data-testid="reject-form"
      onSubmit={(event) => {
        event.preventDefault();
        onReject(reason.trim());
      }}
    >
      <label
        className="block text-sm text-muted-foreground"
        htmlFor="reject-reason"
      >
        {reviewCopy.review.rejectReason}
      </label>
      <input
        className="w-full rounded-md border border-border bg-input px-3 py-2 text-sm"
        id="reject-reason"
        ref={input}
        onChange={(event) => setReason(event.target.value)}
        placeholder={reviewCopy.review.rejectReasonPlaceholder}
        value={reason}
      />
      <div className="flex gap-3">
        <Button
          ariaBusy={busy}
          disabled={busy}
          submit
          testId="confirm-reject"
          variant="primary"
        >
          {reviewCopy.review.rejectConfirm}
        </Button>
        <Button disabled={busy} onClick={onCancel} variant="ghost">
          {reviewCopy.review.rejectCancel}
        </Button>
      </div>
    </form>
  );
}
