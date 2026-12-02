/**
 * The CareerPlug adapter (`docs/SPEC.md` §7.3, bundle C).
 *
 * Ported from Overture `0f52307d:src/server/dispatch/ats/careerplug.ts`: one Rails application form on the apply
 * page, filled through the shared hosted-form adapter. Reading the form over HTTP happens in `reader.ts`.
 */

import type { AtsAdapter } from "../index.ts";
import { createPortalAdapter } from "../portal/adapter.ts";

import { CAREERPLUG_FORM_SELECTOR } from "./reader.ts";

export { CAREERPLUG_FORM_SELECTOR, readCareerplugFormHtml } from "./reader.ts";

/** The CareerPlug adapter registered in `engine/src/ats/index.ts`. */
export const careerplugAdapter: AtsAdapter = createPortalAdapter({
  ats: "careerplug",
  formSelector: CAREERPLUG_FORM_SELECTOR,
});
