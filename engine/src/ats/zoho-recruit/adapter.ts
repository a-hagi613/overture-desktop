/**
 * The Zoho Recruit adapter (`docs/SPEC.md` §7.3, bundle C).
 *
 * Ported from Overture `0f52307d:src/server/dispatch/ats/zoho-recruit.ts`: the careers page opens the form only
 * after a cookie consent and an "I'm interested" step, and the form that carries `rec-form_*` controls is the one
 * this adapter fills. Reading the form over HTTP happens in `reader.ts`.
 */

import type { AtsAdapter } from "../index.ts";
import type { Page } from "playwright-core";

import { createPortalAdapter } from "../portal/adapter.ts";

import { ZOHO_RECRUIT_FORM_SELECTOR } from "./reader.ts";

export {
  ZOHO_RECRUIT_FORM_SELECTOR,
  fetchZohoRecruitForm,
  readZohoRecruitFormJson,
  zohoRecruitApplyFormUrl,
} from "./reader.ts";

const FORM_WAIT_MS = 10_000;

const CONSENT_WAIT_MS = 5000;

/**
 * Clears the two gates Zoho puts in front of its form: the cookie banner and the "I'm interested" step. A gate
 * that is not there is skipped, so a direct form URL still fills.
 *
 * @param page The page the driver opened.
 */
async function openZohoRecruitForm(page: Page) {
  const consent = page.getByRole("button", { name: /accept all/iu }).first();

  if (
    (await consent.count()) > 0 &&
    (await consent.isVisible().catch(() => false))
  ) {
    await consent.click({ timeout: CONSENT_WAIT_MS }).catch(() => undefined);
  }

  const interested = page
    .getByText("I'm interested", { exact: false })
    .or(page.getByText("I’m interested", { exact: false }))
    .first();

  if (
    (await interested.count()) > 0 &&
    (await interested.isVisible().catch(() => false))
  ) {
    await interested.click({ timeout: FORM_WAIT_MS }).catch(() => undefined);
  }
}

/** The Zoho Recruit adapter registered in `engine/src/ats/index.ts`. */
export const zohoRecruitAdapter: AtsAdapter = createPortalAdapter({
  ats: "zoho_recruit",
  formSelector: ZOHO_RECRUIT_FORM_SELECTOR,
  prepare: openZohoRecruitForm,
});
