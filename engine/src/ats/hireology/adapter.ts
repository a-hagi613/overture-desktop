/**
 * The Hireology adapter (`docs/SPEC.md` §7.3, bundle C).
 *
 * Ported from Overture `0f52307d:src/server/dispatch/ats/hireology.ts`: the posting page carries the one
 * application form with the resume upload, filled through the shared hosted-form adapter. Reading the form over
 * HTTP happens in `reader.ts`.
 */

import type { AtsAdapter } from "../index.ts";
import { createPortalAdapter } from "../portal/adapter.ts";

import { HIREOLOGY_FORM_SELECTOR } from "./reader.ts";

export {
  HIREOLOGY_FORM_SELECTOR,
  HIREOLOGY_LABELS,
  readHireologyFormHtml,
} from "./reader.ts";

/** The Hireology adapter registered in `engine/src/ats/index.ts`. */
export const hireologyAdapter: AtsAdapter = createPortalAdapter({
  ats: "hireology",
  formSelector: HIREOLOGY_FORM_SELECTOR,
});
