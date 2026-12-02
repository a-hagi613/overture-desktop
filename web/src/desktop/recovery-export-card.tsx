import { Button } from "../components/ui/button.tsx";
import { Card } from "../components/ui/card.tsx";
import { dsBody } from "../components/ui/ds.ts";
import { recoveryCopy } from "./copy.ts";
import { PassphraseInput } from "./passphrase-input.tsx";
import {
  MIN_RECOVERY_PASSPHRASE,
  recoveryFormState,
} from "./recovery-export.ts";

/** What the recovery card draws and the actions it calls. */
export interface RecoveryExportCardProps {
  /** The second passphrase typed. */
  confirmation: string;
  /** Whether the last save failed. */
  failed: boolean;
  /** The first passphrase typed. */
  passphrase: string;
  /** The engine's saved path, or null before a save. */
  savedPath: string | null;
  /** Whether a save is in flight. */
  saving: boolean;
  /** @param confirmation The second passphrase typed. */
  onConfirmationChange: (confirmation: string) => void;
  /** Saves the file when the form is valid. */
  onExport: () => void;
  /** @param passphrase The first passphrase typed. */
  onPassphraseChange: (passphrase: string) => void;
}

/**
 * The recovery file card (`docs/SPEC.md` §14.1). Two matching passphrases and the engine's saved path, nothing else.
 * @param props The card's data and actions.
 * @param props.confirmation The second passphrase typed.
 * @param props.failed Whether the last save failed.
 * @param props.passphrase The first passphrase typed.
 * @param props.savedPath The engine's saved path, or null before a save.
 * @param props.saving Whether a save is in flight.
 * @param props.onConfirmationChange Receives the second passphrase typed.
 * @param props.onExport Saves the file when the form is valid.
 * @param props.onPassphraseChange Receives the first passphrase typed.
 * @returns The export form.
 */
export function RecoveryExportCard({
  confirmation,
  failed,
  passphrase,
  savedPath,
  saving,
  onConfirmationChange,
  onExport,
  onPassphraseChange,
}: RecoveryExportCardProps) {
  const state = recoveryFormState(passphrase, confirmation, saving);

  return (
    <Card ariaLabelledBy="recovery-export-title" className="space-y-4 p-6">
      <h2
        className="font-sans text-panel-title font-semibold"
        id="recovery-export-title"
      >
        {recoveryCopy.exportHeading}
      </h2>
      <p className={dsBody}>{recoveryCopy.body}</p>
      <form
        className="grid gap-3 sm:grid-cols-2"
        onSubmit={(event) => {
          event.preventDefault();

          if (state.ready) {
            onExport();
          }
        }}
      >
        <div className="space-y-2">
          <label
            className="block text-sm font-semibold"
            htmlFor="recovery-passphrase"
          >
            {recoveryCopy.passphrase}
          </label>
          <PassphraseInput
            ariaDescribedBy="recovery-passphrase-help"
            autoComplete="new-password"
            id="recovery-passphrase"
            onChange={(event) => {
              onPassphraseChange(event.target.value);
            }}
            value={passphrase}
          />
          <p
            className="text-xs text-muted-foreground"
            id="recovery-passphrase-help"
          >
            {recoveryCopy.passphraseHelp(MIN_RECOVERY_PASSPHRASE)}
          </p>
        </div>
        <div className="space-y-2">
          <label
            className="block text-sm font-semibold"
            htmlFor="recovery-confirm"
          >
            {recoveryCopy.confirm}
          </label>
          <PassphraseInput
            autoComplete="new-password"
            id="recovery-confirm"
            invalid={confirmation.length > 0 && state.mismatch}
            onChange={(event) => {
              onConfirmationChange(event.target.value);
            }}
            value={confirmation}
          />
          {confirmation.length > 0 && state.mismatch ? (
            <p className="text-xs text-need">{recoveryCopy.mismatch}</p>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
          <Button disabled={!state.ready} submit>
            {saving ? recoveryCopy.saving : recoveryCopy.save}
          </Button>
          {savedPath === null ? null : (
            <output className="text-sm text-muted-foreground">
              {recoveryCopy.saved(savedPath)}
            </output>
          )}
          {failed ? (
            <p className="text-sm text-need" role="alert">
              {recoveryCopy.saveFailed}
            </p>
          ) : null}
        </div>
      </form>
    </Card>
  );
}
