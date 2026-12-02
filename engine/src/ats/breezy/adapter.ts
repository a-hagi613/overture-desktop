import type { AtsAdapter } from "../index.ts";

import { createPortalAdapter } from "../portal/adapter.ts";
import { BREEZY_FORM_SELECTOR, breezyApplyUrl } from "./reader.ts";

/**
 * The Breezy adapter (`docs/SPEC.md` §7.3, §10.2–§10.5).
 *
 * Ported from Overture `0f52307d:src/server/dispatch/ats/breezy.ts`. Breezy renders its application form in React
 * at the posting's `/apply` URL; the form owns the one application root, so a page with a second form (a
 * newsletter sign-up, a LinkedIn apply) fails closed instead of filling the wrong one. Reading the questionnaire
 * over HTTP happens in `reader.ts`; filling, the pre-submit diff, captcha detection and the confirmation signal
 * come from the shared hosted-form adapter.
 */

export { BREEZY_FORM_SELECTOR, breezyApplyUrl } from "./reader.ts";

/** The Breezy adapter registered in `engine/src/ats/index.ts`. */
export const breezyAdapter: AtsAdapter = createPortalAdapter({
  applyUrl: breezyApplyUrl,
  ats: "breezy",
  formSelector: BREEZY_FORM_SELECTOR,
  resume: {
    fieldName: "cResume",
    label: "Resume",
    pattern: /resume|cv|curriculum/iu,
  },
});
