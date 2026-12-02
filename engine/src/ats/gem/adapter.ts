import type { AtsAdapter } from "../index.ts";

import { createPortalAdapter } from "../portal/adapter.ts";
import { GEM_FORM_SELECTOR } from "./reader.ts";

/**
 * The Gem adapter (`docs/SPEC.md` §7.3, §10.2–§10.5).
 *
 * Ported from Overture `0f52307d:src/server/dispatch/ats/gem.ts`. Gem renders its guest application form as one
 * hosted form; a page with a second form fails closed. HTTP cannot see the form, so `reader.ts` reads it from the
 * live page; the rest comes from the shared hosted-form adapter.
 */

export { GEM_FORM_SELECTOR } from "./reader.ts";

/** The Gem adapter registered in `engine/src/ats/index.ts`. */
export const gemAdapter: AtsAdapter = createPortalAdapter({
  ats: "gem",
  formSelector: GEM_FORM_SELECTOR,
});
