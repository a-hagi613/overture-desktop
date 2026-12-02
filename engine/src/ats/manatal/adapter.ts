/**
 * The Manatal adapter (`docs/SPEC.md` §7.3, bundle C).
 *
 * Ported from Overture `0f52307d:src/server/dispatch/ats/manatal.ts`: a Manatal career site renders one
 * application form on the apply route, and this adapter owns it. Reading the form over HTTP happens in
 * `reader.ts`; filling, the pre-submit diff, captcha detection and the confirmation signal come from the shared
 * hosted-form adapter.
 */

import type { AtsAdapter } from "../index.ts";
import { createPortalAdapter } from "../portal/adapter.ts";

import { MANATAL_FORM_SELECTOR, manatalApplyUrl } from "./reader.ts";

export { MANATAL_FORM_SELECTOR, manatalApplyUrl } from "./reader.ts";

/** The Manatal adapter registered in `engine/src/ats/index.ts`. */
export const manatalAdapter: AtsAdapter = createPortalAdapter({
  applyUrl: manatalApplyUrl,
  ats: "manatal",
  formSelector: MANATAL_FORM_SELECTOR,
});
