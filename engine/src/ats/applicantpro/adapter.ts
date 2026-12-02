/**
 * The ApplicantPro adapter (`docs/SPEC.md` §7.3, bundle D).
 *
 * Ported from Overture `0f52307d:src/server/dispatch/ats/applicantpro.ts`: one guest application form marked with
 * ApplicantPro's own class, filled through the shared hosted-form adapter. Reading the form over HTTP happens in
 * `reader.ts`.
 */

import type { AtsAdapter } from "../index.ts";
import { createPortalAdapter } from "../portal/adapter.ts";

import { APPLICANTPRO_FORM_SELECTOR } from "./reader.ts";

export {
  APPLICANTPRO_FORM_SELECTOR,
  readApplicantProFormHtml,
} from "./reader.ts";

/** The ApplicantPro adapter registered in `engine/src/ats/index.ts`. */
export const applicantproAdapter: AtsAdapter = createPortalAdapter({
  ats: "applicantpro",
  formSelector: APPLICANTPRO_FORM_SELECTOR,
  personGate: {
    detail:
      "ApplicantPro asks the candidate to verify their identity with an email or phone code before the form",
    pattern: /Continue with (?:email|phone)|Verify with a one-time code/iu,
    reason: "login_failed",
    waitMs: 15_000,
  },
});
