/**
 * The HERP adapter (`docs/SPEC.md` §7.3, bundle D).
 *
 * Ported from Overture `0f52307d:src/server/dispatch/ats/herp.ts`: one React form per employer, identified by its
 * `privacyPolicy` consent, filled through the shared hosted-form adapter. Reading the form over HTTP (the page's
 * embedded React props) happens in `reader.ts`. HERP's preview button belongs to the submit step, so it stays
 * P9's executor, not this adapter.
 */

import type { AtsAdapter } from "../index.ts";
import { createPortalAdapter } from "../portal/adapter.ts";

import { HERP_FORM_SELECTOR, herpApplyUrl } from "./reader.ts";

export {
  HERP_FORM_SELECTOR,
  herpApplyUrl,
  readHerpFormHtml,
} from "./reader.ts";

/** HERP's own confirmation copy, on top of the shared English list. */
export const HERP_CONFIRMATION_SOURCES = [
  String.raw`応募を受け付けました`,
  String.raw`応募が完了しました`,
  String.raw`ご応募ありがとうございました`,
];

/** The HERP adapter registered in `engine/src/ats/index.ts`. */
export const herpAdapter: AtsAdapter = createPortalAdapter({
  applyUrl: herpApplyUrl,
  ats: "herp",
  confirmationSources: HERP_CONFIRMATION_SOURCES,
  formSelector: HERP_FORM_SELECTOR,
});
