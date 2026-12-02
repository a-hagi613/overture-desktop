/**
 * The JOIN adapter (`docs/SPEC.md` §7.3, bundle C).
 *
 * Ported from Overture `0f52307d:src/server/dispatch/ats/join-com.ts`: JOIN serves its one application form at
 * the posting's `/apply` suffix, filled through the shared hosted-form adapter. Reading the form over HTTP
 * happens in `reader.ts`.
 */

import type { AtsAdapter } from "../index.ts";
import { createPortalAdapter } from "../portal/adapter.ts";

import { JOIN_COM_FORM_SELECTOR, joinComApplyUrl } from "./reader.ts";

export {
  JOIN_COM_FORM_SELECTOR,
  JOIN_COM_LABELS,
  joinComApplyUrl,
  readJoinComFormHtml,
} from "./reader.ts";

/** The JOIN adapter registered in `engine/src/ats/index.ts`. */
export const joinComAdapter: AtsAdapter = createPortalAdapter({
  applyUrl: joinComApplyUrl,
  ats: "join_com",
  formSelector: JOIN_COM_FORM_SELECTOR,
  personGate: {
    detail:
      "JOIN asks for a security check and email sign-in before the application form",
    pattern: /Sicherheitsprüfung|Weiter mit Google/iu,
    reason: "login_failed",
  },
});
