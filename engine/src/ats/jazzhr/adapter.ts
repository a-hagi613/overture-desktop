import type { AtsAdapter } from "../index.ts";

import { createPortalAdapter } from "../portal/adapter.ts";
import { JAZZHR_FORM_SELECTOR } from "./reader.ts";

/**
 * The JazzHR adapter (`docs/SPEC.md` §7.3, §10.2–§10.5).
 *
 * Ported from Overture `0f52307d:src/server/dispatch/ats/jazzhr.ts`. JazzHR's hosted apply page renders one
 * application form: two ids anchor the classic and the live layout, and the data-testid form covers the newer one.
 * The live page names its form `form_submit_new_resume`, and there is no bare `form` fallback, so a second form on
 * the page fails closed. Reading the form over HTTP happens in `reader.ts`; the rest comes from the shared
 * hosted-form adapter.
 */

export { JAZZHR_FORM_SELECTOR } from "./reader.ts";

/**
 * The live JazzHR form submits through an anchor rather than a button, so the board names it in addition to the
 * generic pair. The executor owns the submit click (P9); this adapter never uses it.
 */
export const JAZZHR_SUBMIT_SELECTOR =
  "#resumator-submit-resume, button[type='submit'], input[type='submit']";

/** The JazzHR adapter registered in `engine/src/ats/index.ts`. */
export const jazzhrAdapter: AtsAdapter = createPortalAdapter({
  ats: "jazzhr",
  formSelector: JAZZHR_FORM_SELECTOR,
});
