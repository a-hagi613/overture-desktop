/**
 * The CATS adapter (`docs/SPEC.md` §7.3, bundle D).
 *
 * Ported from Overture `0f52307d:src/server/dispatch/ats/catsone.ts`: one guest application form carrying CATS's
 * data marker, filled through the shared hosted-form adapter. Reading the form over HTTP happens in `reader.ts`.
 */

import type { AtsAdapter } from "../index.ts";
import { createPortalAdapter } from "../portal/adapter.ts";

import { catsoneApplyUrl, CATSONE_FORM_SELECTOR } from "./reader.ts";

export { CATSONE_FORM_SELECTOR, readCatsoneFormHtml } from "./reader.ts";

/** The CATS adapter registered in `engine/src/ats/index.ts`. */
export const catsoneAdapter: AtsAdapter = createPortalAdapter({
  ats: "catsone",
  applyUrl: catsoneApplyUrl,
  formSelector: CATSONE_FORM_SELECTOR,
});
