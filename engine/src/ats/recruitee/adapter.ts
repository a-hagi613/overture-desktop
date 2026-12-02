import type { Page } from "playwright-core";

import type { PortalAdapterConfig } from "../portal/adapter.ts";
import { createPortalAdapter } from "../portal/adapter.ts";

import { RECRUITEE_FORM_SELECTOR, recruiteeApplyUrl } from "./reader.ts";

/**
 * The Recruitee filler, verifier and confirmation signal (`docs/SPEC.md` §10.2–§10.5).
 *
 * Ported from Overture `0f52307d:src/server/dispatch/ats/recruitee.ts`. The live board now renders its candidate
 * form on the posting itself (`form#offer-application-form`); older boards still serve the same form at the
 * posting's `/c/new` route. The prepare step stays on the posting when its form is already there and only
 * follows `/c/new` when it is not, so a posting URL fills either layout without a 404 detour.
 */

/**
 * Whether the page already shows Recruitee's application form.
 *
 * @param page The posting page the driver opened.
 * @returns True when the form is visible.
 */
const hasForm = async (page: Page) =>
  await page
    .locator(RECRUITEE_FORM_SELECTOR)
    .first()
    .isVisible()
    .catch(() => false);

/**
 * Opens the form's own route only when the page the driver opened does not already carry it.
 *
 * @param page The posting page the driver opened.
 * @returns True; the shared filler re-checks the form itself.
 */
async function openRecruiteeForm(page: Page) {
  if (await hasForm(page)) {
    return true;
  }

  const target = recruiteeApplyUrl(page.url());

  if (target !== null && target !== page.url()) {
    await page.goto(target, { waitUntil: "domcontentloaded" });
  }

  return true;
}

const recruiteeConfig: PortalAdapterConfig = {
  ats: "recruitee",
  formSelector: RECRUITEE_FORM_SELECTOR,
  prepare: openRecruiteeForm,
  resume: {
    fieldName: "candidate[cv]",
    label: "Resume",
    pattern: /resume|cv|curriculum/iu,
  },
};

/** The Recruitee adapter registered in `engine/src/ats/index.ts`. */
export const recruiteeAdapter = createPortalAdapter(recruiteeConfig);
