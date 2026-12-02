/**
 * The Paylocity adapter (`docs/SPEC.md` §7.3, bundle D).
 *
 * Ported from Overture `0f52307d:src/server/dispatch/ats/paylocity.ts`: the Apply page carries the one
 * application form, filled through the shared hosted-form adapter. An employer that requires a candidate account
 * shows a sign-in page instead, which the form selector never matches, so nothing is filled. Reading the form
 * over HTTP happens in `reader.ts`.
 */

import type { AtsAdapter } from "../index.ts";
import { createPortalAdapter } from "../portal/adapter.ts";

import { PAYLOCITY_FORM_SELECTOR, paylocityApplyUrl } from "./reader.ts";

export {
  PAYLOCITY_FORM_SELECTOR,
  paylocityApplyUrl,
  readPaylocityFormHtml,
} from "./reader.ts";

/** The Paylocity adapter registered in `engine/src/ats/index.ts`. */
export const paylocityAdapter: AtsAdapter = createPortalAdapter({
  applyUrl: paylocityApplyUrl,
  ats: "paylocity",
  formSelector: PAYLOCITY_FORM_SELECTOR,
  resumeLocator: "#btn-resume",
  resumeShown: async (page, filename) => {
    const text = await page
      .locator("body")
      .textContent()
      .catch(() => null);

    return (text ?? "").includes(filename);
  },
});
