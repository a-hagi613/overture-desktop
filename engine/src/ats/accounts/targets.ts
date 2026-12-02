import type { AccountFamily } from "./store.ts";

/**
 * Where each family's create-account step lives (`docs/SPEC.md` §12.1).
 *
 * The account step sits before the application step on the tenant's own flow. The selectors and control names
 * are the ones the family keeps stable across tenants: Workday names every control by `data-automation-id`,
 * SuccessFactors ships the Career Site Builder register form.
 */

/** One family's create-account form. */
export interface AccountSignupTarget {
  /** The one form or step container the account controls live in. */
  formSelector: string;
  emailField: string;
  passwordField: string;
  /** The tenant's "verify/confirm password" control, which holds the same generated password. */
  confirmField: string;
  /** The candidate-account terms checkbox; only a stored consent lets the flow tick it. */
  termsField: string;
  /** The tenant's own Create Account button; the flow uses a trusted click. */
  submitButton: string;
  /** Where the tenant asks for an emailed code. */
  codeField: string;
  /** The sign-in step prep may use with a stored account; it never creates. */
  signInFormSelector: string;
  signInEmailField: string;
  signInPasswordField: string;
  signInSubmitButton: string;
}

export const ACCOUNT_SIGNUP_TARGETS = {
  successfactors: {
    codeField: "#otp",
    confirmField: "confirmPassword",
    emailField: "email",
    formSelector: 'form[data-careersite-form="register"]',
    passwordField: "password",
    signInEmailField: "email",
    signInFormSelector: 'form[data-careersite-form="login"]',
    signInPasswordField: "password",
    signInSubmitButton: "#loginSubmit",
    submitButton: "#registerSubmit",
    termsField: "#termsCheckbox",
  },
  workday: {
    codeField: "#verificationCode",
    confirmField: "verifyPassword",
    emailField: "email",
    formSelector: '[data-automation-id="createAccountPage"]',
    passwordField: "password",
    signInEmailField: "email",
    signInFormSelector: '[data-automation-id="signInPage"]',
    signInPasswordField: "password",
    signInSubmitButton: '[data-automation-id="signInSubmitButton"]',
    submitButton: '[data-automation-id="createAccountSubmitButton"]',
    termsField: '[data-automation-id="createAccountCheckbox"]',
  },
} as const satisfies Record<AccountFamily, AccountSignupTarget>;
