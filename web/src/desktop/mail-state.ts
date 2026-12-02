// desktop: the desktop-only mailbox form rules and result states (`docs/SPEC.md` §12).

import type {
  MailAccountTestResult,
  MailAccountUpdate,
  MailAccountView,
} from "@overture/shared";

import { mailCopy } from "./copy.ts";

/** The three fields a person fills to connect a mailbox. */
export interface MailFormValue {
  appPassword: string;
  host: string;
  user: string;
}

/** The form starts empty every time: a saved app password is never sent back to the screen. */
export const EMPTY_MAIL_FORM: MailFormValue = {
  appPassword: "",
  host: "",
  user: "",
};

/** The app password mail providers generate is exactly this many characters. */
export const MAIL_APP_PASSWORD_LENGTH = 16;

/** One message per field, or null when the field is acceptable. */
export interface MailFormErrors {
  appPassword: string | null;
  host: string | null;
  user: string | null;
}

/** The one line under the buttons: what the engine said, and whether it was good news. */
export interface MailResult {
  ok: boolean;
  text: string;
}

/**
 * Checks the three fields before Save is offered.
 * @param value The current form value.
 * @returns One message per unacceptable field.
 */
export function mailFormErrors(value: MailFormValue): MailFormErrors {
  const { appPassword } = value;
  let appPasswordError: string | null = null;

  if (appPassword === "") {
    appPasswordError = mailCopy.required;
  } else if (appPassword.length !== MAIL_APP_PASSWORD_LENGTH) {
    appPasswordError = mailCopy.appPasswordLength;
  }

  return {
    appPassword: appPasswordError,
    host: value.host.trim() === "" ? mailCopy.required : null,
    user: value.user.trim() === "" ? mailCopy.required : null,
  };
}

/**
 * @param value The current form value.
 * @returns True only when every field passes its rule.
 */
export function mailFormValid(value: MailFormValue): boolean {
  const errors = mailFormErrors(value);

  return (
    errors.appPassword === null && errors.host === null && errors.user === null
  );
}

/**
 * Builds the engine request from the form: the host and address lose surrounding spaces, the app password is
 * sent exactly as typed because it is a secret, not a label.
 * @param value The current form value.
 * @returns The update the engine's `PUT /api/v1/mail/account` accepts.
 */
export function mailUpdateFrom(value: MailFormValue): MailAccountUpdate {
  return {
    appPassword: value.appPassword,
    host: value.host.trim(),
    user: value.user.trim(),
  };
}

/**
 * @param view The connection the engine reports.
 * @returns The one-line status the screen shows.
 */
export function mailStatusText(view: MailAccountView): string {
  if (view.configured && view.host !== null && view.user !== null) {
    return mailCopy.connected(view.host, view.user);
  }

  return mailCopy.notConnected;
}

/**
 * Turns the engine's check into the line under the buttons. The engine's own sentence is kept verbatim, so a
 * failure never turns into a made-up success or a provider's raw error code (`docs/SPEC.md` §2).
 * @param answer The engine's check result.
 * @returns The result line, marked as good or bad news.
 */
export function mailTestResult(answer: MailAccountTestResult): MailResult {
  return { ok: answer.ok, text: answer.reason };
}
