/**
 * The isolved Hire adapter (`docs/SPEC.md` §7.3, bundle D).
 *
 * Ported from Overture `0f52307d:src/server/dispatch/ats/isolved-hire.ts`: one hosted guest application form,
 * filled through the shared hosted-form adapter. Reading the form over HTTP happens in `reader.ts`.
 */

import type { AtsAdapter } from "../index.ts";
import { createPortalAdapter } from "../portal/adapter.ts";

import { ISOLVED_HIRE_FORM_SELECTOR } from "./reader.ts";

export {
  ISOLVED_HIRE_FORM_SELECTOR,
  readIsolvedHireFormHtml,
} from "./reader.ts";

/** The isolved Hire adapter registered in `engine/src/ats/index.ts`. */
export const isolvedHireAdapter: AtsAdapter = createPortalAdapter({
  ats: "isolved_hire",
  formSelector: ISOLVED_HIRE_FORM_SELECTOR,
  personGate: {
    detail:
      "isolved Hire asks the candidate to verify their identity with an email or phone code before the form",
    pattern: /Continue with (?:email|phone)|Verify with a one-time code/iu,
    reason: "login_failed",
    waitMs: 15_000,
  },
});
