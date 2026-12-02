/**
 * The onlyfy adapter (`docs/SPEC.md` §7.3, bundle D).
 *
 * Ported from Overture `0f52307d:src/server/dispatch/ats/onlyfy.ts`: one hosted guest application form, filled
 * through the shared hosted-form adapter. Reading the form over HTTP happens in `reader.ts`.
 */

import type { AtsAdapter } from "../index.ts";
import { createPortalAdapter } from "../portal/adapter.ts";

import { ONLYFY_FORM_SELECTOR, onlyfyApplyUrl } from "./reader.ts";

export {
  ONLYFY_FORM_SELECTOR,
  onlyfyApplyUrl,
  readOnlyfyFormHtml,
} from "./reader.ts";

/** The onlyfy adapter registered in `engine/src/ats/index.ts`. */
export const onlyfyAdapter: AtsAdapter = createPortalAdapter({
  applyUrl: onlyfyApplyUrl,
  ats: "onlyfy",
  formSelector: ONLYFY_FORM_SELECTOR,
  resumeShown: async (page, filename) => {
    const text = await page
      .locator("body")
      .textContent()
      .catch(() => null);

    return (text ?? "").includes(filename);
  },
});
