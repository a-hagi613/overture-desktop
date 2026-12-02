/**
 * The HiringThing adapter (`docs/SPEC.md` §7.3, bundle C).
 *
 * Ported from Overture `0f52307d:src/server/dispatch/ats/hiringthing.ts`: one hosted guest application form,
 * filled through the shared hosted-form adapter. Reading the form over HTTP happens in `reader.ts`.
 */

import type { AtsAdapter } from "../index.ts";
import { createPortalAdapter } from "../portal/adapter.ts";

import { HIRINGTHING_FORM_SELECTOR, openHiringthingForm } from "./reader.ts";

export {
  HIRINGTHING_FORM_SELECTOR,
  openHiringthingForm,
  readHiringthingFormHtml,
} from "./reader.ts";

/** The HiringThing adapter registered in `engine/src/ats/index.ts`. */
export const hiringthingAdapter: AtsAdapter = createPortalAdapter({
  ats: "hiringthing",
  formSelector: HIRINGTHING_FORM_SELECTOR,
  pageResumeSelector: "input.dz-hidden-input",
  prepare: openHiringthingForm,
  resumeShown: async (page, filename) => {
    const text = await page
      .locator("body")
      .textContent()
      .catch(() => null);

    return (text ?? "").includes(filename);
  },
});
