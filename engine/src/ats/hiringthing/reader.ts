/**
 * HiringThing's HTTP reader (`docs/SPEC.md` §8 step 2).
 *
 * Ported from Overture `0f52307d:src/server/dispatch/ats/hiringthing.ts`: HiringThing renders its guest
 * application form as one hosted HTML form, so prep reads it from the page response. The form's own id is the
 * anchor; a page with a second form fails closed.
 */

import { createPortalHtmlReader } from "../portal/reader.ts";

/** The one HiringThing guest application form. */
export const HIRINGTHING_FORM_SELECTOR = "form#hiringthing-apply";

/** HiringThing's HTTP form read, keyed by its own path. */
export const hiringthingReader = createPortalHtmlReader({
  path: "hiringthing",
});

/**
 * Reads a HiringThing apply page's form from its first HTML response.
 *
 * @param rawHtml The apply page HTML.
 * @returns The form's questions, whether a form was found, and any control the read cannot fill.
 */
export const readHiringthingFormHtml = hiringthingReader.readHtml;
