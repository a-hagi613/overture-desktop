import type { AtsAdapter } from "../index.ts";

import { createPortalAdapter } from "../portal/adapter.ts";
import { RIPPLING_FORM_SELECTOR, ripplingApplyUrl } from "./reader.ts";

/**
 * The Rippling adapter (`docs/SPEC.md` §7.3, §10.2–§10.5).
 *
 * Ported from Overture `0f52307d:src/server/dispatch/ats/rippling.ts`, re-recorded from the current live form: the
 * posting's job page links the one React form on its `/apply` route, whose controls carry `data-testid` names and
 * whose uploads have no name or id. A page with a second form fails closed. HTTP cannot see the form, so
 * `reader.ts` reads it from the live page; the rest comes from the shared hosted-form adapter.
 */

export { RIPPLING_FORM_SELECTOR } from "./reader.ts";

/** The Rippling adapter registered in `engine/src/ats/index.ts`. */
export const ripplingAdapter: AtsAdapter = createPortalAdapter({
  applyUrl: ripplingApplyUrl,
  ats: "rippling",
  formSelector: RIPPLING_FORM_SELECTOR,
  resumeLocator: "input[data-testid='input-resume']",
});
