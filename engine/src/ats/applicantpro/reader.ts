/**
 * ApplicantPro's HTTP reader (`docs/SPEC.md` §8 step 2).
 *
 * Ported from Overture `0f52307d:src/server/dispatch/ats/applicantpro.ts`: ApplicantPro marks its guest
 * application form with its own class, and the form response carries every control, so prep reads it over HTTP.
 * The class is part of the selector, so a page with a second form fails closed.
 */

import { createPortalHtmlReader } from "../portal/reader.ts";

/** The one ApplicantPro guest application form. */
export const APPLICANTPRO_FORM_SELECTOR =
  "form#application-form.applicantpro-apply";

/** ApplicantPro's HTTP form read, keyed by its own path. */
export const applicantproReader = createPortalHtmlReader({
  path: "applicantpro",
});

/**
 * Reads an ApplicantPro apply page's form from its first HTML response.
 *
 * @param rawHtml The apply page HTML.
 * @returns The form's questions, whether a form was found, and any control the read cannot fill.
 */
export const readApplicantProFormHtml = applicantproReader.readHtml;
