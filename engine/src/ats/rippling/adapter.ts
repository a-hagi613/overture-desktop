import type { AtsAdapter } from "../index.ts";

import { createPortalAdapter } from "../portal/adapter.ts";
import { RIPPLING_FORM_SELECTOR } from "./reader.ts";

/**
 * The Rippling adapter (`docs/SPEC.md` §7.3, §10.2–§10.5).
 *
 * Ported from Overture `0f52307d:src/server/dispatch/ats/rippling.ts`. Rippling's form is one React form with a
 * stable test id; a page with a second form fails closed. HTTP cannot see the form, so `reader.ts` reads it from
 * the live page; the rest comes from the shared hosted-form adapter.
 */

export { RIPPLING_FORM_SELECTOR } from "./reader.ts";

/** The Rippling adapter registered in `engine/src/ats/index.ts`. */
export const ripplingAdapter: AtsAdapter = createPortalAdapter({
  ats: "rippling",
  formSelector: RIPPLING_FORM_SELECTOR,
});
