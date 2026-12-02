import type { Page } from "playwright-core";

import type { AtsAdapter } from "../index.ts";

import { createPortalAdapter } from "../portal/adapter.ts";
import { FORM_APPEAR_MS } from "../greenhouse/forms/engine.ts";
import { BAMBOOHR_FORM_SELECTOR } from "./reader.ts";

/**
 * The BambooHR adapter (`docs/SPEC.md` §7.3, §10.2–§10.5).
 *
 * Ported from Overture `0f52307d:src/server/dispatch/ats/bamboohr.ts`. BambooHR renders the application form on
 * the posting's own careers page, sometimes behind an "Apply for this job" button; the one form with the resume
 * upload is filled, and a page with a sign-in or newsletter form beside it fails closed instead. Reading the form
 * over HTTP happens in `reader.ts`; filling, the pre-submit diff, captcha detection and the confirmation signal
 * come from the shared hosted-form adapter.
 */

export { BAMBOOHR_FORM_SELECTOR } from "./reader.ts";

const APPLY_CONTROL = /apply(?: for this job)?/iu;

/**
 * Reveals the application form when the careers page opens with only an Apply button.
 *
 * @param page The careers page the driver opened.
 * @returns True when the form is visible (already, or after the button was clicked).
 */
export async function openBamboohrForm(page: Page) {
  const form = page.locator(BAMBOOHR_FORM_SELECTOR).first();
  const apply = page.getByRole("button", { name: APPLY_CONTROL }).first();

  if (await form.isVisible().catch(() => false)) {
    return true;
  }

  try {
    await Promise.race([
      form.waitFor({ state: "visible", timeout: FORM_APPEAR_MS }),
      apply.waitFor({ state: "visible", timeout: FORM_APPEAR_MS }),
    ]);
  } catch {
    return false;
  }

  if (await form.isVisible().catch(() => false)) {
    return true;
  }

  if (
    (await apply.count()) === 0 ||
    !(await apply.isVisible().catch(() => false))
  ) {
    return false;
  }

  await apply.click({ timeout: 10_000 }).catch(() => undefined);

  try {
    await page.locator(BAMBOOHR_FORM_SELECTOR).first().waitFor({
      state: "visible",
      timeout: FORM_APPEAR_MS,
    });

    return true;
  } catch {
    return false;
  }
}

/** The BambooHR adapter registered in `engine/src/ats/index.ts`. */
export const bamboohrAdapter: AtsAdapter = createPortalAdapter({
  ats: "bamboohr",
  formSelector: BAMBOOHR_FORM_SELECTOR,
  prepare: openBamboohrForm,
  resume: {
    fieldName: "resumeFileId",
    hiddenAfter: "resumeFileId",
    label: "Resume",
    pattern: /resume|cv|curriculum/iu,
  },
});
