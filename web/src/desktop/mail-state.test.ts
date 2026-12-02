// desktop: unit tests for the desktop-only mailbox form rules and result states (`docs/SPEC.md` §12).

import { describe, expect, test } from "bun:test";

import { mailCopy } from "./copy.ts";
import {
  EMPTY_MAIL_FORM,
  MAIL_APP_PASSWORD_LENGTH,
  mailFormErrors,
  mailFormValid,
  mailStatusText,
  mailTestResult,
  mailUpdateFrom,
} from "./mail-state.ts";

const VALID = {
  appPassword: "abcd-efgh-ijkl-m",
  host: "imap.example.test",
  user: "person@example.test",
} as const;

describe("mailbox form validation", () => {
  test("an empty form names every required field", () => {
    expect(mailFormErrors(EMPTY_MAIL_FORM)).toEqual({
      appPassword: mailCopy.required,
      host: mailCopy.required,
      user: mailCopy.required,
    });
    expect(mailFormValid(EMPTY_MAIL_FORM)).toBe(false);
  });

  test("whitespace does not count as a filled host or address", () => {
    expect(mailFormErrors({ ...VALID, host: "   ", user: "\t" })).toEqual({
      appPassword: null,
      host: mailCopy.required,
      user: mailCopy.required,
    });
  });

  test("the app password must be exactly 16 characters", () => {
    expect(MAIL_APP_PASSWORD_LENGTH).toBe(16);
    expect(mailFormErrors({ ...VALID, appPassword: "short" }).appPassword).toBe(
      mailCopy.appPasswordLength,
    );
    expect(
      mailFormErrors({ ...VALID, appPassword: "abcdefghijklmnopq" })
        .appPassword,
    ).toBe(mailCopy.appPasswordLength);
    expect(
      mailFormErrors({ ...VALID, appPassword: "abcdefghijklmnop" }).appPassword,
    ).toBeNull();
    expect(mailFormValid(VALID)).toBe(true);
  });

  test("a save sends the trimmed host and address and the password as typed", () => {
    expect(
      mailUpdateFrom({
        ...VALID,
        host: "  imap.example.test:1993 ",
        user: " person@example.test ",
      }),
    ).toEqual({
      appPassword: "abcd-efgh-ijkl-m",
      host: "imap.example.test:1993",
      user: "person@example.test",
    });
  });
});

describe("mailbox status and result states", () => {
  test("says which mailbox is connected, and when none is", () => {
    expect(
      mailStatusText({
        configured: true,
        host: "imap.example.test",
        user: "person@example.test",
      }),
    ).toBe("Connected to imap.example.test as person@example.test.");
    expect(mailStatusText({ configured: false, host: null, user: null })).toBe(
      "No mailbox connected yet.",
    );
  });

  test("a passing check keeps the engine's own sentence", () => {
    expect(
      mailTestResult({
        ok: true,
        reason: "Connected to imap.example.test and opened the inbox.",
      }),
    ).toEqual({
      ok: true,
      text: "Connected to imap.example.test and opened the inbox.",
    });
  });

  test("a failed check keeps the engine's reason and marks it as a failure", () => {
    const answer = {
      ok: false,
      reason:
        "That address or app password was not accepted. Use an app password, not your normal password.",
    } as const;

    expect(mailTestResult(answer)).toEqual({
      ok: false,
      text: answer.reason,
    });
  });
});
