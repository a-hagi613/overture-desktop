import type { Page } from "playwright-core";

import type { AtsAdapter } from "../index.ts";

import { createPortalAdapter } from "../portal/adapter.ts";
import { FORM_APPEAR_MS } from "../greenhouse/forms/engine.ts";
import {
  JOBVITE_CLOSED,
  JOBVITE_CONSENT_SELECTOR,
  JOBVITE_FORM_SELECTOR,
  JOBVITE_RESUME_SELECTOR,
  jobviteApplyUrl,
} from "./reader.ts";

/**
 * The Jobvite adapter (`docs/SPEC.md` §7.3, §10.2–§10.5).
 *
 * Ported from Overture `0f52307d:src/server/dispatch/ats/jobvite.ts`. Jobvite serves a data-consent gate in front
 * of its guest application form, portals the resume control outside that form, and closes a posting with its own
 * copy. The application form is the one Angular form that owns the whole application; a page with a second copy
 * fails closed. Reading the form over HTTP happens in `reader.ts`; the rest comes from the shared hosted-form
 * adapter.
 */

export {
  JOBVITE_CLOSED,
  JOBVITE_CONSENT_SELECTOR,
  JOBVITE_FORM_SELECTOR,
  JOBVITE_NEXT_SELECTOR,
  JOBVITE_RESUME_SELECTOR,
  jobviteApplyUrl,
} from "./reader.ts";

/**
 * Accepts Jobvite's data-consent gate when the apply page shows one, so the real application form can open. The
 * consent gate never submits an application.
 *
 * @param page The apply page the browser opened.
 * @returns True when the application form is reachable (consent accepted or not shown).
 */
export async function acceptJobviteConsent(page: Page) {
  const consent = page.locator(JOBVITE_CONSENT_SELECTOR);

  if ((await consent.count()) === 0) {
    return true;
  }

  const select = consent.locator("#jv-country-select");

  if (
    (await select.count()) === 0 ||
    (await select.locator("option").count()) < 2
  ) {
    return false;
  }

  await select.selectOption({ index: 1 });

  const accept = consent
    .getByRole("button", { name: /^(?:i\s*)?accept$/iu })
    .first();

  if ((await accept.count()) === 0) {
    return false;
  }

  await accept.click({ timeout: FORM_APPEAR_MS });

  try {
    await page.locator(JOBVITE_FORM_SELECTOR).first().waitFor({
      state: "visible",
      timeout: FORM_APPEAR_MS,
    });
  } catch {
    return false;
  }

  return (await page.locator(JOBVITE_FORM_SELECTOR).count()) === 1;
}

/** The Jobvite adapter registered in `engine/src/ats/index.ts`. */
export const jobviteAdapter: AtsAdapter = createPortalAdapter({
  applyUrl: jobviteApplyUrl,
  ats: "jobvite",
  closed: JOBVITE_CLOSED,
  formSelector: JOBVITE_FORM_SELECTOR,
  pageResumeSelector: JOBVITE_RESUME_SELECTOR,
  prepare: acceptJobviteConsent,
});
