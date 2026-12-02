/**
 * The Softgarden adapter (`docs/SPEC.md` §7.3, bundle C).
 *
 * Ported from Overture `0f52307d:src/server/dispatch/ats/softgarden.ts`: the apply page at
 * `/job/{id}/apply` carries the one application form with the submit control, filled through the shared
 * hosted-form adapter. Reading the form over HTTP happens in `reader.ts`.
 */

import type { AtsAdapter } from "../index.ts";
import { createPortalAdapter } from "../portal/adapter.ts";

import { SOFTGARDEN_FORM_SELECTOR, softgardenApplyUrl } from "./reader.ts";

export {
  SOFTGARDEN_FORM_SELECTOR,
  SOFTGARDEN_LABELS,
  readSoftgardenFormHtml,
  softgardenApplyUrl,
} from "./reader.ts";

/** The Softgarden adapter registered in `engine/src/ats/index.ts`. */
export const softgardenAdapter: AtsAdapter = createPortalAdapter({
  applyUrl: softgardenApplyUrl,
  ats: "softgarden",
  formSelector: SOFTGARDEN_FORM_SELECTOR,
  resumeShown: async (page, filename) => {
    const text = await page
      .locator("body")
      .textContent()
      .catch(() => null);

    return (text ?? "").includes(filename);
  },
});
