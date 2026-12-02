/**
 * The extended account-step vocabulary and the symbol password (`docs/design/workday-sf-accounts.md` §1, §5).
 *
 * These are the phrases the recorded Workday and SuccessFactors fixtures print. They decide an outcome, never an
 * answer, a password or an email.
 */

import { describe, expect, test } from "bun:test";

import {
  ACCOUNT_OUTCOMES,
  classifyAccountText,
} from "../../engine/src/ats/accounts/signup.ts";
import {
  ACCOUNT_PASSWORD_LENGTH,
  generateAccountPassword,
} from "../../engine/src/ats/accounts/password.ts";

const bytes =
  (values: readonly number[]) =>
  (count: number): Uint8Array =>
    new Uint8Array(
      Array.from(
        { length: count },
        (_unused, index) => values[index % values.length] ?? 7,
      ),
    );

describe("§5 the account password carries a symbol", () => {
  test("has a lowercase, an uppercase, a digit and a symbol", () => {
    const password = generateAccountPassword(bytes([5, 60, 120, 200, 240]));

    expect(password).toHaveLength(ACCOUNT_PASSWORD_LENGTH);
    expect(/[a-z]/u.test(password)).toBe(true);
    expect(/[A-Z]/u.test(password)).toBe(true);
    expect(/[0-9]/u.test(password)).toBe(true);
    expect(/[!@#$%^&*\-_=+?]/u.test(password)).toBe(true);
  });

  test("the symbol set leaves out glyphs a tenant prints alike", () => {
    const password = generateAccountPassword(bytes([9, 33, 77, 133, 201]));

    expect(password).not.toMatch(/[`'"\\/|<>()[\]{}:;.,]/u);
  });
});

describe("§1 extended account outcomes", () => {
  test("names every outcome the flow maps", () => {
    expect([...ACCOUNT_OUTCOMES]).toEqual([
      "created",
      "account_exists",
      "login_failed",
      "password_refused",
      "locked",
      "verify_email",
      "unknown",
    ]);
  });

  test("reads the verification step instead of calling it created", () => {
    expect(
      classifyAccountText({
        formPresent: false,
        text: "Check your email. We sent you a verification link to finish creating your account.",
      }),
    ).toBe("verify_email");
  });

  test("reads a tenant lock", () => {
    expect(
      classifyAccountText({
        formPresent: true,
        text: "Your account is temporarily locked after too many failed attempts.",
      }),
    ).toBe("locked");
  });

  test("reads a password the tenant's own rule refused", () => {
    expect(
      classifyAccountText({
        formPresent: true,
        text: "Your password must contain a special character.",
      }),
    ).toBe("password_refused");
  });

  test("an account that exists still beats every other phrase", () => {
    expect(
      classifyAccountText({
        formPresent: true,
        text: "An account already exists for this email. Check your email to verify it.",
      }),
    ).toBe("account_exists");
  });
});
