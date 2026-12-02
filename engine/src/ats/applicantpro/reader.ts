/**
 * ApplicantPro's HTTP reader (`docs/SPEC.md` §8 step 2).
 *
 * Ported from Overture `0f52307d:src/server/dispatch/ats/applicantpro.ts`: ApplicantPro marks its guest
 * application form with its own class, and the form response carries every control, so prep reads it over HTTP.
 * The class is part of the selector, so a page with a second form fails closed.
 */

import { createPortalHtmlReader } from "../portal/reader.ts";
import type { PersonGate } from "../../prep/form.ts";

/** The one ApplicantPro guest application form. */
export const APPLICANTPRO_FORM_SELECTOR =
  "form#application-form.applicantpro-apply";

/** ApplicantPro's HTTP form read, keyed by its own path. */
export const applicantproReader = createPortalHtmlReader({
  gateFor: applicantProPersonGate,
  path: "applicantpro",
});

/**
 * Recognises ApplicantPro's identity check before the form.
 *
 * Live postings mount the same `inline-auth` component as isolved Hire and offer "Continue with email" or
 * "Continue with phone" plus a one-time code. The engine never creates an account or answers an identity check.
 *
 * @param rawHtml The posting response.
 * @returns The gate, or null when the page carries a guest application form.
 */
export function applicantProPersonGate(rawHtml: string): PersonGate | null {
  if (
    /id="inline_auth"/u.test(rawHtml) ||
    /<inline-auth\b/u.test(rawHtml) ||
    /Continue with (?:email|phone)/iu.test(rawHtml) ||
    /Verify with a one-time code/iu.test(rawHtml)
  ) {
    return {
      detail:
        "ApplicantPro asks the candidate to verify their identity with an email or phone code before the form",
      reason: "login_failed",
    };
  }

  return null;
}

/**
 * Reads an ApplicantPro apply page's form from its first HTML response.
 *
 * @param rawHtml The apply page HTML.
 * @returns The form's questions, whether a form was found, and any control the read cannot fill.
 */
export const readApplicantProFormHtml = applicantproReader.readHtml;
