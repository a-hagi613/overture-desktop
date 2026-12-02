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
}

export const ACCOUNT_SIGNUP_TARGETS = {
  successfactors: {
    confirmField: "confirmPassword",
    emailField: "email",
    formSelector: 'form[data-careersite-form="register"]',
    passwordField: "password",
  },
  workday: {
    confirmField: "verifyPassword",
    emailField: "email",
    formSelector: '[data-automation-id="createAccountPage"]',
    passwordField: "password",
  },
} as const satisfies Record<AccountFamily, AccountSignupTarget>;
