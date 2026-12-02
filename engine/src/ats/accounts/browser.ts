/**
 * The Playwright side of the tenant account flow (`docs/design/workday-sf-accounts.md` §4–§7).
 *
 * The orchestration in `flow.ts` decides everything; this adapter only reads and writes the tenant's own page.
 * It never solves a challenge, never types into `beecatcher`, and never treats `noCaptchaWrapper` as a captcha:
 * only an embedded recaptcha/hcaptcha/turnstile frame counts.
 */

import type { Page } from "playwright-core";

import type { FormRead } from "../../prep/form.ts";
import { readSuccessFactorsBrowserForm } from "../successfactors/reader.ts";
import { readWorkdayBrowserForm } from "../workday/reader.ts";
import { fillAccountSignup, readAccountOutcome } from "./signup.ts";
import { ACCOUNT_SIGNUP_TARGETS } from "./targets.ts";
import type { AccountFamily } from "./store.ts";
import type {
  AccountPageOutcome,
  AccountStep,
  TenantAccountBrowser,
  TenantAccountPage,
} from "./flow.ts";

/** How long a rendered step has to appear before the adapter calls the page unexpected. */
const STEP_WAIT_MS = 5000;

/** How long a post-click or post-sign-in update has to settle. */
const SETTLE_MS = 3000;

/** Copy that means the tenant closed the posting or the account step. */
const CLOSED_TEXT =
  /(?:no longer available|position (?:has been )?(?:filled|closed)|job (?:is )?closed)/iu;

/** Copy that means the tenant locked the account or the attempts. */
const LOCKED_TEXT =
  /(?:account (?:is |has been )?locked|temporarily locked|too many (?:failed )?attempts)/iu;

/** Copy that means a verification mail is waiting. */
const VERIFY_EMAIL_TEXT =
  /(?:check your (?:email|inbox)|verify your (?:email|account)|activate your account|we (?:have )?sent)/iu;

/** The real challenge providers; a wrapper name like `noCaptchaWrapper` is deliberately not one. */
const CHALLENGE_FRAME = /(?:recaptcha|hcaptcha|turnstile)/iu;

/**
 * Whether the page embeds a real challenge frame.
 *
 * @param page The open page.
 * @returns True only for an embedded recaptcha/hcaptcha/turnstile frame.
 */
export async function detectChallenge(
  page: Page,
): Promise<{ present: boolean; provider: string | null }> {
  for (const frame of page.frames()) {
    const url = frame.url();

    if (CHALLENGE_FRAME.test(url)) {
      let provider = "turnstile";

      if (/recaptcha/iu.test(url)) {
        provider = "recaptcha";
      } else if (/hcaptcha/iu.test(url)) {
        provider = "hcaptcha";
      }

      return { present: true, provider };
    }
  }

  const embeds = page.locator(
    'iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="turnstile"]',
  );

  return (await embeds.count()) > 0
    ? { present: true, provider: "embedded" }
    : { present: false, provider: null };
}

/**
 * Reads the page's visible text, collapsed.
 *
 * @param page The open page.
 * @returns The visible text, safe to classify and never to store.
 */
async function visibleText(page: Page): Promise<string> {
  return (
    (await page
      .locator("body")
      .textContent()
      .catch(() => "")) ?? ""
  )
    .replaceAll(/\s+/gu, " ")
    .trim();
}

function selectorsFor(ats: AccountFamily) {
  return ACCOUNT_SIGNUP_TARGETS[ats];
}

/**
 * Wraps one Playwright page as the flow's `TenantAccountPage`.
 *
 * @param page The page the driver opened at the tenant's apply URL.
 * @param ats The family whose account step this is.
 * @returns The page seam.
 */
export function createAccountPage(
  page: Page,
  ats: AccountFamily,
): TenantAccountPage {
  const target = selectorsFor(ats);

  const step = async (): Promise<AccountStep> => {
    const challenge = await detectChallenge(page);

    if (challenge.present) {
      return { kind: "challenge", provider: challenge.provider };
    }

    if ((await page.locator(target.formSelector).count()) > 0) {
      return { kind: "account_form" };
    }

    if ((await page.locator(target.signInFormSelector).count()) > 0) {
      return { kind: "sign_in" };
    }

    const text = await visibleText(page);

    if (LOCKED_TEXT.test(text)) {
      return { kind: "locked" };
    }

    if (CLOSED_TEXT.test(text)) {
      return { kind: "closed" };
    }

    if (VERIFY_EMAIL_TEXT.test(text)) {
      return { kind: "verify_email" };
    }

    return {
      kind: "unexpected",
      detail: "the tenant showed a step the flow does not recognise",
    };
  };

  return {
    acceptTerms: async () => {
      const box = page.locator(target.termsField);

      if ((await box.count()) === 0) {
        // The consent says the person accepted the terms, so a page without the control is not one we may create on.
        return false;
      }

      try {
        await box.first().check({ timeout: STEP_WAIT_MS });
      } catch {
        return false;
      }

      return await box
        .first()
        .isChecked()
        .catch(() => false);
    },
    challenge: async () => await detectChallenge(page),
    clickCreate: async () => {
      await page
        .locator(target.submitButton)
        .first()
        .click({ timeout: STEP_WAIT_MS });
    },
    close: async () => {
      // The apply driver owns one persistent page and reuses it on the next open; closing it here would make the
      // driver create a replacement page, which Camoufox does not support after the original is gone.
      await Promise.resolve();
    },
    enterCode: async (code) => {
      const field = page.locator(target.codeField);

      if ((await field.count()) === 0) {
        return false;
      }

      try {
        await field.first().fill(code);
      } catch {
        return false;
      }

      const typed =
        (await field
          .first()
          .inputValue()
          .catch(() => "")) === code;

      if (typed) {
        await field
          .first()
          .press("Enter")
          .catch(() => undefined);
      }

      return typed;
    },
    fillAccount: async ({ email, password }) =>
      await fillAccountSignup(page, { ats, email, password }),
    followLink: async (link) => {
      await page.goto(link, { waitUntil: "domcontentloaded", timeout: 30_000 });
      await page.waitForTimeout(SETTLE_MS / 3);
    },
    readForm: async (): Promise<FormRead> =>
      ats === "workday"
        ? await readWorkdayBrowserForm(page)
        : await readSuccessFactorsBrowserForm(page),
    readOutcome: async (): Promise<AccountPageOutcome> =>
      await readAccountOutcome(page, ats),
    signIn: async ({ email, password }) => {
      const form = page.locator(target.signInFormSelector).first();

      await form
        .locator(`[name="${target.signInEmailField}"]`)
        .fill(email)
        .catch(async () => {
          await form.locator(target.signInEmailField).fill(email);
        });
      await form
        .locator(`[name="${target.signInPasswordField}"]`)
        .fill(password)
        .catch(async () => {
          await form.locator(target.signInPasswordField).fill(password);
        });
      await page
        .locator(target.signInSubmitButton)
        .first()
        .click({ timeout: STEP_WAIT_MS });
      await page.waitForTimeout(SETTLE_MS);

      return await readAccountOutcome(page, ats);
    },
    step,
  };
}

/**
 * Builds the flow's browser seam over the engine's page opener.
 *
 * @param openPage Opens one page at the apply URL (the apply browser's `open`).
 * @returns The browser seam.
 */
export function createPlaywrightAccountBrowser(
  openPage: (url: string) => Promise<Page>,
): TenantAccountBrowser {
  return {
    open: async ({ applyUrl, ats }) =>
      createAccountPage(await openPage(applyUrl), ats),
  };
}
