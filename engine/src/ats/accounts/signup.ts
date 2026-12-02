import type { Page } from "playwright-core";

import type { FormScope } from "../greenhouse/forms/engine.ts";

import {
  controlById,
  fillField,
  openForm,
} from "../greenhouse/forms/engine.ts";
import { ACCOUNT_SIGNUP_TARGETS } from "./targets.ts";
import type { AccountFamily } from "./store.ts";

/**
 * The account step a Workday or SuccessFactors tenant may put before its application form (§12.1).
 *
 * The engine does exactly one attempt: it fills the tenant's create-account form with the user's email and the
 * generated password, the executor clicks the tenant's own button, and the outcome is read from the page after
 * that click. "Account already exists" becomes `account_exists` and a rejected sign-in becomes `login_failed`;
 * neither is retried, and no password is ever guessed or reset.
 */

/** What the tenant's page said after the account step. */
export const ACCOUNT_OUTCOMES = [
  "created",
  "account_exists",
  "login_failed",
  "password_refused",
  "locked",
  "verify_email",
  "unknown",
] as const;

export type AccountOutcome = (typeof ACCOUNT_OUTCOMES)[number];

/** Copy that means the email already has an account on this tenant. */
const ACCOUNT_EXISTS_TEXT = [
  String.raw`already (?:have|has) an account`,
  String.raw`already (?:registered|in use|exists)`,
  String.raw`account (?:with|for) (?:this|that) email (?:already )?(?:exists|registered)`,
  String.raw`email (?:address )?is already`,
  String.raw`an account .{0,40}already exists`,
] as const;

/** Copy that means the tenant locked the account or the creation attempts (`§8`). */
const LOCKED_TEXT = [
  String.raw`account (?:is |has been )?locked`,
  String.raw`(?:temporarily|temporary) locked`,
  String.raw`too many (?:failed )?(?:sign[- ]?in |login )?attempts`,
] as const;

/** Copy that refuses the generated password itself, rather than a wrong sign-in (`§5`). */
const PASSWORD_REFUSED_TEXT = [
  String.raw`password (?:does not|doesn't) meet`,
  String.raw`password must (?:contain|include|have|be at least)`,
  String.raw`password (?:is )?too weak`,
  String.raw`password requirements?`,
  String.raw`(?:special|symbol) character`,
] as const;

/** Copy that means the tenant sent a verification email or link (`§6`). */
const VERIFY_EMAIL_TEXT = [
  String.raw`check your (?:email|inbox)`,
  String.raw`verify your (?:email|account)`,
  String.raw`we (?:have )?sent (?:you )?an? (?:email|link)`,
  String.raw`(?:verification|confirmation|activation) (?:email|link) (?:has been |was )?sent`,
  String.raw`activate your account`,
] as const;

/** Copy that means the tenant refused the sign-in or the password. */
const LOGIN_FAILED_TEXT = [
  String.raw`incorrect (?:email|username|password)`,
  String.raw`(?:invalid|wrong) (?:email|username|password|credentials)`,
  String.raw`passwords? (?:do not|don't) match`,
  String.raw`unable to sign in`,
] as const;

/**
 * The text a person can actually see, with hidden elements skipped.
 *
 * Tenants keep an invisible error template in the page so they can reveal a message without a reload; reading
 * the whole `textContent` would treat that template as something the tenant said. This walks the visible text
 * nodes only.
 *
 * @param page The page to read.
 * @returns The visible text, whitespace collapsed.
 */
async function visibleText(page: Page) {
  const text = await page
    .evaluate(() => {
      const walker = document.createTreeWalker(
        document.body,
        NodeFilter.SHOW_TEXT,
      );

      const parts: string[] = [];

      // One visible text node at a time; a hidden template or an unopened panel is skipped.
      while (walker.nextNode()) {
        const node = walker.currentNode;
        const parent = node.parentElement;

        if (parent === null) {
          continue;
        }

        const style = globalThis.getComputedStyle(parent);

        if (style.display === "none" || style.visibility === "hidden") {
          continue;
        }

        parts.push(node.textContent ?? "");
      }

      return parts.join(" ");
    })
    .catch(() => "");

  return text.replaceAll(/\s+/gu, " ").trim();
}

/**
 * Reads an outcome from what the page shows, without a browser: the executor calls the same rule through
 * `readAccountOutcome`, and the tests pin every phrase a tenant is known to print.
 *
 * @param input The page's visible text and whether the account form is still on it.
 * @returns The outcome.
 */
export function classifyAccountText(input: {
  text: string;
  formPresent: boolean;
}): AccountOutcome {
  const text = input.text.replaceAll(/\s+/gu, " ").trim();

  if (
    ACCOUNT_EXISTS_TEXT.some((pattern) => new RegExp(pattern, "iu").test(text))
  ) {
    return "account_exists";
  }

  if (LOCKED_TEXT.some((pattern) => new RegExp(pattern, "iu").test(text))) {
    return "locked";
  }

  if (
    PASSWORD_REFUSED_TEXT.some((pattern) =>
      new RegExp(pattern, "iu").test(text),
    )
  ) {
    return "password_refused";
  }

  if (
    LOGIN_FAILED_TEXT.some((pattern) => new RegExp(pattern, "iu").test(text))
  ) {
    return "login_failed";
  }

  if (
    VERIFY_EMAIL_TEXT.some((pattern) => new RegExp(pattern, "iu").test(text))
  ) {
    return "verify_email";
  }

  return input.formPresent ? "unknown" : "created";
}

/**
 * Fills one tenant's create-account form with the user's email and the generated password.
 *
 * @param page The page showing the tenant's account step.
 * @param input The family, the user's email and the generated password.
 * @returns True when the email, the password and its confirmation were all written.
 */
export async function fillAccountSignup(
  page: Page,
  input: { ats: AccountFamily; email: string; password: string },
): Promise<boolean> {
  const target = ACCOUNT_SIGNUP_TARGETS[input.ats];
  const scope: FormScope | null = await openForm(page, target.formSelector);

  if (scope === null) {
    return false;
  }

  const email = await fillField(scope, target.emailField, input.email);

  const password = await fillSecret(
    scope,
    target.passwordField,
    input.password,
  );

  const confirmation = await fillSecret(
    scope,
    target.confirmField,
    input.password,
  );

  return email && password && confirmation;
}

/**
 * Writes a password control and reads it straight back.
 *
 * The shared form engine deliberately never types into a password input: it only answers application fields.
 * The account step is the one place this app fills a password, and it is always the tenant's own generate-
 * password control with the password the engine just created.
 *
 * @param scope The account step's container.
 * @param fieldName The tenant's control name.
 * @param value The generated password.
 * @returns True when the control now holds that value.
 */
async function fillSecret(
  scope: FormScope,
  fieldName: string,
  value: string,
): Promise<boolean> {
  const control = controlById(scope, fieldName);

  if ((await control.count()) === 0) {
    return false;
  }

  try {
    await control.fill(value);
  } catch {
    return false;
  }

  return (await control.inputValue().catch(() => "")) === value;
}

/**
 * Reads what the tenant said after the account step, from what the page shows a person.
 *
 * Hidden markup is ignored on purpose: every tenant ships an invisible error template, and only copy the page
 * actually renders counts.
 *
 * @param page The page after the executor clicked the tenant's own button.
 * @param ats The family whose account step ran.
 * @returns The outcome the executor records; `unknown` is treated exactly like `login_failed`.
 */
export async function readAccountOutcome(
  page: Page,
  ats: AccountFamily,
): Promise<AccountOutcome> {
  const text = await visibleText(page);

  const form = await openForm(
    page,
    ACCOUNT_SIGNUP_TARGETS[ats].formSelector,
    500,
  );

  return classifyAccountText({ formPresent: form !== null, text });
}
