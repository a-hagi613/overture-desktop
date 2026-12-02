import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { z } from "zod";

import { copy } from "../../lib/copy.ts";
import { engineClient } from "../../lib/engine.ts";
import { Button } from "../ui/button.tsx";
import { Card } from "../ui/card.tsx";
import { Input } from "../ui/input.tsx";

/** PENDING CONTRACT (see onboarding-api.ts): the engine answers with where it saved the file. */
const SavedSchema = z.object({ path: z.string().min(1) });

const MIN_PASSPHRASE = 12;

/**
 * Writes the database key, encrypted with a passphrase, to a recovery file (`docs/SPEC.md` §14.1).
 * The user is asked after onboarding and can do it again from Settings.
 * @param props The card's title.
 * @param props.title The card's heading.
 * @returns The export form.
 */
export function RecoveryExportForm({
  title = copy.recovery.exportHeading,
}: {
  title?: string;
}) {
  const [passphrase, setPassphrase] = useState("");
  const [confirm, setConfirm] = useState("");
  const tooShort = passphrase.length < MIN_PASSPHRASE;
  const mismatch = passphrase !== confirm;

  const save = useMutation({
    mutationFn: async () =>
      engineClient().request("POST", "/api/v1/recovery/export", SavedSchema, {
        body: { passphrase },
      }),
  });

  return (
    <Card ariaLabelledBy="recovery-export-title" className="space-y-4 p-6">
      <h2
        className="font-sans text-panel-title font-semibold"
        id="recovery-export-title"
      >
        {title}
      </h2>
      <p className="text-sm leading-relaxed text-muted-foreground">
        {copy.recovery.body}
      </p>
      <form
        className="grid gap-3 sm:grid-cols-2"
        onSubmit={(event) => {
          event.preventDefault();

          if (!tooShort && !mismatch) {
            save.mutate();
          }
        }}
      >
        <div className="space-y-2">
          <label
            className="block text-sm font-semibold"
            htmlFor="recovery-passphrase"
          >
            {copy.recovery.passphrase}
          </label>
          <Input
            autoComplete="new-password"
            id="recovery-passphrase"
            onChange={setPassphrase}
            type="password"
            value={passphrase}
          />
          <p className="text-xs text-muted-foreground">
            {copy.recovery.passphraseHelp(MIN_PASSPHRASE)}
          </p>
        </div>
        <div className="space-y-2">
          <label
            className="block text-sm font-semibold"
            htmlFor="recovery-confirm"
          >
            {copy.recovery.confirm}
          </label>
          <Input
            autoComplete="new-password"
            id="recovery-confirm"
            invalid={confirm.length > 0 && mismatch}
            onChange={setConfirm}
            type="password"
            value={confirm}
          />
          {confirm.length > 0 && mismatch ? (
            <p className="text-xs text-need">{copy.recovery.mismatch}</p>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
          <Button
            disabled={tooShort || mismatch || save.isPending}
            submit
            testId="recovery-export"
          >
            {save.isPending ? copy.recovery.saving : copy.recovery.save}
          </Button>
          {save.isSuccess ? (
            <output className="text-sm text-muted-foreground">
              {copy.recovery.saved(save.data.path)}
            </output>
          ) : null}
          {save.isError ? (
            <p className="text-sm text-need" role="alert">
              {copy.recovery.saveFailed}
            </p>
          ) : null}
        </div>
      </form>
    </Card>
  );
}
