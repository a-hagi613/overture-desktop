import type { Page } from "playwright-core";

import type {
  AdapterField,
  AdapterFillReport,
  AdapterPlan,
  AdapterVerification,
  AtsAdapter,
} from "../index.ts";
import type { FormScope } from "../greenhouse/forms/engine.ts";

import { detectCaptcha } from "../greenhouse/captcha.ts";
import { controlById } from "../greenhouse/forms/engine.ts";
import {
  fillFamilyForm,
  formFieldIdFor,
  verifyFamilyForm,
} from "../family-form.ts";

/**
 * The Workday filler and verifier, on the driver-agnostic `Page` (`docs/SPEC.md` §10.2–§10.5).
 *
 * Workday renders each apply step as one `applyFlowPage` container whose controls keep the same
 * `data-automation-id` values across tenants (`legalNameSection_firstName`, `email`, `phoneNumber`,
 * `addressSection_addressLine1`, …). The account step a tenant may ask for before this page belongs to
 * `../accounts/`, not here, so this adapter only writes the approved answers into the step the executor opened
 * and never clicks Submit (§2.8).
 *
 * The fill and verify work is shared with SuccessFactors in `../family-form.ts`; this file owns what is
 * Workday's alone: the step selector, the automation-id field lookup and the confirmation signal.
 */

/**
 * The one container a filled Workday application step lives in. Every step page of a tenant's flow carries
 * this automation id, so a page with a second container fails closed in `openForm` instead of mixing two
 * steps' answers.
 */
export const WORKDAY_FORM_SELECTOR = '[data-automation-id="applyFlowPage"]';

/**
 * Escapes a value for use inside a quoted selector, the way the form engine does.
 *
 * @param raw The attribute value to embed.
 * @returns The value with quotes and backslashes escaped.
 */
const cssValue = (raw: string) => raw.replaceAll(/["\\]/gu, String.raw`\$&`);

/**
 * The control a planned Workday field maps to.
 *
 * The plan normally carries Workday's own automation id as the control name, which the step's input uses for
 * `id` and `data-automation-id` alike. A tenant question may name the control differently, so the
 * `data-automation-id` attribute is tried next, then the label Workday printed.
 *
 * @param scope The one verified step container.
 * @param field The planned field.
 * @returns The control id, or null when no control matches.
 */
export async function workdayFieldIdFor(
  scope: FormScope,
  field: AdapterField,
): Promise<string | null> {
  if (field.fieldName !== null && field.fieldName !== "") {
    const direct = controlById(scope, field.fieldName);

    if ((await direct.count()) > 0) {
      return field.fieldName;
    }

    const automation = scope.root
      .locator(`[data-automation-id="${cssValue(field.fieldName)}"]`)
      .first();

    const automationId = await automation.getAttribute("id").catch(() => null);

    if (automationId !== null && automationId !== "") {
      return automationId;
    }
  }

  return await formFieldIdFor(scope, field);
}

const WORKDAY_FORM = {
  formSelector: WORKDAY_FORM_SELECTOR,
  resolveFieldId: workdayFieldIdFor,
};

/**
 * Opens the Workday application step and writes every approved answer, with human typing and pauses (§10.2).
 *
 * The resume is uploaded last: Workday parses an uploaded resume and re-renders the step, which would wipe a
 * field filled before it.
 *
 * @param page The page the driver opened.
 * @param plan The approved answers, options and resume.
 * @returns What was filled, skipped and refused.
 */
export async function fillWorkdayForm(
  page: Page,
  plan: AdapterPlan,
): Promise<AdapterFillReport> {
  return await fillFamilyForm(page, plan, WORKDAY_FORM);
}

/**
 * Re-reads every filled control and diffs it against the approved plan (§10.4), and reports a visible captcha
 * (§10.5).
 *
 * @param page The page the fill ran on.
 * @param plan The approved answers, options and resume.
 * @returns The verdict plus the captcha signal; Submit is allowed only for `ok` with no captcha.
 */
export async function verifyWorkdayForm(
  page: Page,
  plan: AdapterPlan,
): Promise<AdapterVerification> {
  return await verifyFamilyForm(page, plan, WORKDAY_FORM);
}

export { resumeFieldOf as workdayResumeFieldOf } from "../family-form.ts";

/** Text Workday prints once an application has gone through, checked only when the form is gone. */
const WORKDAY_CONFIRMATION_TEXT = [
  String.raw`thank you for (?:applying|your application)`,
  String.raw`your application has been (?:successfully )?submitted`,
  String.raw`application (?:received|submitted)`,
  String.raw`we(?:['’]?ve| have) received your application`,
] as const;

/**
 * Recognises Workday's confirmation step after a submit (§10.2): the flow's confirmation page, or the
 * thank-you text once the apply container is gone.
 *
 * @param page The page after the submit click.
 * @returns True when Workday confirmed the application.
 */
export async function readWorkdayConfirmation(page: Page): Promise<boolean> {
  try {
    await page.waitForFunction(
      (sources) => {
        if (
          document.querySelector('[data-automation-id="confirmationPage"]') !==
          null
        ) {
          return true;
        }

        // A step that is still an apply step never counts, however its copy reads.
        if (
          document.querySelector('[data-automation-id="applyFlowPage"]') !==
          null
        ) {
          return false;
        }

        const body = document.body.textContent;

        return sources.some((source) => new RegExp(source, "iu").test(body));
      },
      [...WORKDAY_CONFIRMATION_TEXT],
      { timeout: 10_000 },
    );
  } catch {
    return false;
  }

  return true;
}

/** The Workday adapter registered in `engine/src/ats/index.ts`. */
export const workdayAdapter: AtsAdapter = {
  ats: "workday",
  captcha: detectCaptcha,
  confirmation: readWorkdayConfirmation,
  fill: fillWorkdayForm,
  formSelector: WORKDAY_FORM_SELECTOR,
  verify: verifyWorkdayForm,
};
