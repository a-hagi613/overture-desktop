import type { Page } from "playwright-core";

import type {
  AdapterFillReport,
  AdapterPlan,
  AdapterVerification,
  AtsAdapter,
} from "../index.ts";

import { detectCaptcha } from "../greenhouse/captcha.ts";
import { fillFamilyForm, verifyFamilyForm } from "../family-form.ts";

/**
 * The SuccessFactors filler and verifier, on the driver-agnostic `Page` (`docs/SPEC.md` §10.2–§10.5).
 *
 * A SuccessFactors Career Site Builder application is one `data-careersite-form` form whose controls are named
 * by the tenant's field mapping (`firstName`, `lastName`, `email`, `phone`, `country`, and the tenant's own
 * question ids). Registration on the tenant happens before this form and lives in `../accounts/`, so this
 * adapter only writes the approved answers into the form the executor opened and never clicks Submit (§2.8).
 *
 * The fill and verify work is shared with Workday in `../family-form.ts`; this file owns what is
 * SuccessFactors' alone: the form selector and the confirmation signal.
 */

/**
 * The one application form a SuccessFactors career site renders. Career Site Builder marks the form it posts
 * with `data-careersite-form="application"`; a page with a second such form fails closed in `openForm`.
 */
export const SUCCESSFACTORS_FORM_SELECTOR =
  'form[data-careersite-form="application"]';

const SUCCESSFACTORS_FORM = { formSelector: SUCCESSFACTORS_FORM_SELECTOR };

/**
 * Opens the SuccessFactors application form and writes every approved answer, with human typing and pauses
 * (§10.2).
 *
 * The resume is uploaded last: SuccessFactors parses an uploaded resume and re-renders the form.
 *
 * @param page The page the driver opened.
 * @param plan The approved answers, options and resume.
 * @returns What was filled, skipped and refused.
 */
export async function fillSuccessFactorsForm(
  page: Page,
  plan: AdapterPlan,
): Promise<AdapterFillReport> {
  return await fillFamilyForm(page, plan, SUCCESSFACTORS_FORM);
}

/**
 * Re-reads every filled control and diffs it against the approved plan (§10.4), and reports a visible captcha
 * (§10.5).
 *
 * @param page The page the fill ran on.
 * @param plan The approved answers, options and resume.
 * @returns The verdict plus the captcha signal; Submit is allowed only for `ok` with no captcha.
 */
export async function verifySuccessFactorsForm(
  page: Page,
  plan: AdapterPlan,
): Promise<AdapterVerification> {
  return await verifyFamilyForm(page, plan, SUCCESSFACTORS_FORM);
}

/** Text a career site prints once an application has gone through. */
const SUCCESSFACTORS_CONFIRMATION_TEXT = [
  String.raw`thank you for (?:applying|your application|your interest)`,
  String.raw`your application (?:has been|was) (?:successfully )?(?:submitted|received)`,
  String.raw`application (?:successfully )?submitted`,
  String.raw`we (?:have|['’]ve) received your application`,
] as const;

/** Confirmation paths Career Site Builder redirects to after a submit. */
const SUCCESSFACTORS_CONFIRMATION_PATH =
  /\/(?:thanks|thank-you|confirmation)\/?$/iu;

/**
 * Recognises SuccessFactors' confirmation page after a submit (§10.2): the thank-you path, or the thank-you
 * text once the application form is gone.
 *
 * @param page The page after the submit click.
 * @returns True when the career site confirmed the application.
 */
export async function readSuccessFactorsConfirmation(
  page: Page,
): Promise<boolean> {
  try {
    await page.waitForFunction(
      ({ sources, path }) => {
        if (new RegExp(path, "iu").test(globalThis.location.pathname)) {
          return true;
        }

        if (
          document.querySelector('form[data-careersite-form="application"]') !==
          null
        ) {
          return false;
        }

        const body = document.body.textContent;

        return sources.some((source) => new RegExp(source, "iu").test(body));
      },
      {
        path: SUCCESSFACTORS_CONFIRMATION_PATH.source,
        sources: [...SUCCESSFACTORS_CONFIRMATION_TEXT],
      },
      { timeout: 10_000 },
    );
  } catch {
    return false;
  }

  return true;
}

/** The SuccessFactors adapter registered in `engine/src/ats/index.ts`. */
export const successFactorsAdapter: AtsAdapter = {
  ats: "successfactors",
  captcha: detectCaptcha,
  confirmation: readSuccessFactorsConfirmation,
  fill: fillSuccessFactorsForm,
  formSelector: SUCCESSFACTORS_FORM_SELECTOR,
  verify: verifySuccessFactorsForm,
};
