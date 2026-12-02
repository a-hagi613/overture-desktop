import type { AtsAdapter } from "../index.ts";

import { createPortalAdapter } from "../portal/adapter.ts";
import { PINPOINT_FORM_SELECTOR, pinpointApplyUrl } from "./reader.ts";

/**
 * The Pinpoint adapter (`docs/SPEC.md` §7.3, §10.2–§10.5).
 *
 * Ported from Overture `0f52307d:src/server/dispatch/ats/pinpoint.ts`. Pinpoint serves the posting at
 * `/postings/{uuid}` and the application form at its `/applications/new` page; the form root is the one
 * application form there, and a page with two form roots fails closed. Reading the form over HTTP happens in
 * `reader.ts`; the rest comes from the shared hosted-form adapter.
 */

export { PINPOINT_FORM_SELECTOR, pinpointApplyUrl } from "./reader.ts";

/** The Pinpoint adapter registered in `engine/src/ats/index.ts`. */
export const pinpointAdapter: AtsAdapter = createPortalAdapter({
  applyUrl: pinpointApplyUrl,
  ats: "pinpoint",
  formSelector: PINPOINT_FORM_SELECTOR,
});
