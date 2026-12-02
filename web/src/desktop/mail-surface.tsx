// desktop: the desktop-only mailbox card, drawn from the copied Overture primitives (`docs/SPEC.md` §12).

import type { MailAccountView } from "@overture/shared";

import { Button } from "../components/ui/button.tsx";
import { Card } from "../components/ui/card.tsx";
import { dsBody, dsCardTitle } from "../components/ui/ds.ts";
import { Input } from "../components/ui/input.tsx";
import { mailCopy } from "./copy.ts";
import { PassphraseInput } from "./passphrase-input.tsx";
import { mailFormErrors, mailFormValid, mailStatusText } from "./mail-state.ts";
import type { MailFormValue, MailResult } from "./mail-state.ts";

/** What the mailbox card draws and the actions it calls. */
export interface MailSurfaceProps {
  /** Whether the disconnect confirmation is open. */
  confirming: boolean;
  /** Whether a disconnect request is in flight. */
  deletePending: boolean;
  /** Closes the disconnect confirmation without disconnecting. */
  onCancelDelete: () => void;
  /** Sends the disconnect request. */
  onConfirmDelete: () => void;
  /** Opens the disconnect confirmation. */
  onRequestDelete: () => void;
  /** Receives every field edit. */
  onFieldChange: (field: keyof MailFormValue, value: string) => void;
  /** Sends the save request. */
  onSave: () => void;
  /** Sends the connection check. */
  onTest: () => void;
  /** The engine's last save or check answer, or null before either. */
  result: MailResult | null;
  /** Whether the last save failed before reaching the engine. */
  saveFailed: boolean;
  /** Whether a save request is in flight. */
  savePending: boolean;
  /** Whether the last check failed before reaching the engine. */
  testFailed: boolean;
  /** Whether a check request is in flight. */
  testPending: boolean;
  /** The current field values. */
  value: MailFormValue;
  /** The connection the engine reports. */
  view: MailAccountView;
}

/**
 * The mailbox card. Presentational: the page owns the requests, so this file only renders the fields, the guide,
 * the engine's status and the buttons.
 * @param props The connection, the form, the last result and the actions.
 * @param props.confirming Whether the disconnect confirmation is open.
 * @param props.deletePending Whether a disconnect request is in flight.
 * @param props.onCancelDelete Closes the disconnect confirmation without disconnecting.
 * @param props.onConfirmDelete Sends the disconnect request.
 * @param props.onFieldChange Receives every field edit.
 * @param props.onRequestDelete Opens the disconnect confirmation.
 * @param props.onSave Sends the save request.
 * @param props.onTest Sends the connection check.
 * @param props.result The engine's last save or check answer, or null before either.
 * @param props.saveFailed Whether the last save failed before reaching the engine.
 * @param props.savePending Whether a save request is in flight.
 * @param props.testFailed Whether the last check failed before reaching the engine.
 * @param props.testPending Whether a check request is in flight.
 * @param props.value The current field values.
 * @param props.view The connection the engine reports.
 * @returns The mailbox card.
 */
export function MailSurface({
  confirming,
  deletePending,
  onCancelDelete,
  onConfirmDelete,
  onFieldChange,
  onRequestDelete,
  onSave,
  onTest,
  result,
  saveFailed,
  savePending,
  testFailed,
  testPending,
  value,
  view,
}: MailSurfaceProps) {
  const errors = mailFormErrors(value);

  const passwordInvalid =
    value.appPassword !== "" && errors.appPassword !== null;

  return (
    <Card ariaLabelledBy="mail-title" className="space-y-4 p-6">
      <div className="space-y-1">
        <h2 className={dsCardTitle} id="mail-title">
          {mailCopy.heading}
        </h2>
        <p className={dsBody}>{mailCopy.body}</p>
      </div>

      <p className="text-sm" data-testid="mail-status">
        {mailStatusText(view)}
      </p>

      <div className="space-y-4">
        <div className="space-y-1">
          <label className="text-sm font-medium" htmlFor="mail-host">
            {mailCopy.hostLabel}
          </label>
          <Input
            ariaDescribedBy="mail-host-help"
            autoComplete="off"
            id="mail-host"
            name="mail-host"
            onChange={(event) => {
              onFieldChange("host", event.target.value);
            }}
            required
            value={value.host}
          />
          <p className="text-xs text-muted-foreground" id="mail-host-help">
            {mailCopy.hostHelp}
          </p>
        </div>

        <div className="space-y-1">
          <label className="text-sm font-medium" htmlFor="mail-user">
            {mailCopy.userLabel}
          </label>
          <Input
            ariaDescribedBy="mail-user-help"
            autoComplete="email"
            id="mail-user"
            name="mail-user"
            onChange={(event) => {
              onFieldChange("user", event.target.value);
            }}
            required
            type="email"
            value={value.user}
          />
          <p className="text-xs text-muted-foreground" id="mail-user-help">
            {mailCopy.userHelp}
          </p>
        </div>

        <div className="space-y-1">
          <label className="text-sm font-medium" htmlFor="mail-password">
            {mailCopy.appPasswordLabel}
          </label>
          <PassphraseInput
            ariaDescribedBy={
              passwordInvalid
                ? "mail-password-help mail-password-error"
                : "mail-password-help"
            }
            autoComplete="off"
            id="mail-password"
            invalid={passwordInvalid}
            name="mail-app-password"
            onChange={(event) => {
              onFieldChange("appPassword", event.target.value);
            }}
            value={value.appPassword}
          />
          <p className="text-xs text-muted-foreground" id="mail-password-help">
            {mailCopy.appPasswordHelp}
          </p>
          {passwordInvalid ? (
            <p
              className="text-xs font-medium text-need"
              id="mail-password-error"
              role="alert"
            >
              {mailCopy.appPasswordLength}
            </p>
          ) : null}
        </div>
      </div>

      <details className="rounded-lg border border-border p-3">
        <summary className="text-sm font-medium">
          {mailCopy.guideHeading}
        </summary>
        <ol className="mt-2 space-y-1 text-sm text-muted-foreground">
          <li>{mailCopy.guideGmail}</li>
          <li>{mailCopy.guideOutlook}</li>
          <li>{mailCopy.guideIcloud}</li>
        </ol>
      </details>

      <div className="flex flex-wrap items-center gap-3">
        <Button
          disabled={!mailFormValid(value) || savePending}
          onClick={onSave}
        >
          {savePending ? mailCopy.saving : mailCopy.save}
        </Button>

        <Button
          disabled={!view.configured || testPending}
          onClick={onTest}
          variant="outline"
        >
          {testPending ? mailCopy.testing : mailCopy.test}
        </Button>

        {view.configured && confirming ? (
          <>
            <Button
              disabled={deletePending}
              onClick={onConfirmDelete}
              variant="destructive"
            >
              {mailCopy.deleteConfirm}
            </Button>
            <Button onClick={onCancelDelete} variant="ghost">
              {mailCopy.deleteCancel}
            </Button>
          </>
        ) : (
          <Button
            disabled={!view.configured || deletePending}
            onClick={onRequestDelete}
            variant="ghost"
          >
            {deletePending ? mailCopy.disconnecting : mailCopy.disconnect}
          </Button>
        )}
      </div>

      <output
        aria-live="polite"
        className={
          result?.ok === false
            ? "block text-sm text-need"
            : "block text-sm text-muted-foreground"
        }
        data-testid="mail-result"
      >
        {result?.text ?? ""}
      </output>

      {saveFailed ? (
        <p className="text-sm text-need" role="alert">
          {mailCopy.saveFailed}
        </p>
      ) : null}

      {testFailed ? (
        <p className="text-sm text-need" role="alert">
          {mailCopy.testFailed}
        </p>
      ) : null}

      <p className="text-xs text-muted-foreground">{mailCopy.passwordStored}</p>
    </Card>
  );
}
