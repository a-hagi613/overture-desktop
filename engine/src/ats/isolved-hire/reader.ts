/**
 * isolved Hire's HTTP reader (`docs/SPEC.md` §8 step 2).
 *
 * Ported from Overture `0f52307d:src/server/dispatch/ats/isolved-hire.ts`: isolved Hire renders its guest
 * application form as one hosted HTML form in the page response, and the form's own id is the anchor, so a page
 * with a second form fails closed.
 */

import { createPortalHtmlReader } from "../portal/reader.ts";
import type { PersonGate } from "../../prep/form.ts";

/** The one isolved Hire guest application form. */
export const ISOLVED_HIRE_FORM_SELECTOR = "form#isolvedhire-application-form";

/** isolved Hire's HTTP form read, keyed by its own path. */
export const isolvedHireReader = createPortalHtmlReader({
  gateFor: isolvedHirePersonGate,
  path: "isolved_hire",
});

/**
 * Recognises isolved Hire's identity check before the form.
 *
 * Live postings mount an `inline-auth` component that offers "Continue with email" or "Continue with phone" and a
 * one-time code. The engine never creates an account or answers an identity check.
 *
 * @param rawHtml The posting response.
 * @returns The gate, or null when the page carries a guest application form.
 */
export function isolvedHirePersonGate(rawHtml: string): PersonGate | null {
  if (
    /id="inline_auth"/u.test(rawHtml) ||
    /<inline-auth\b/u.test(rawHtml) ||
    /Continue with (?:email|phone)/iu.test(rawHtml) ||
    /Verify with a one-time code/iu.test(rawHtml)
  ) {
    return {
      detail:
        "isolved Hire asks the candidate to verify their identity with an email or phone code before the form",
      reason: "login_failed",
    };
  }

  return null;
}

/**
 * Reads an isolved Hire apply page's form from its first HTML response.
 *
 * @param rawHtml The apply page HTML.
 * @returns The form's questions, whether a form was found, and any control the read cannot fill.
 */
export const readIsolvedHireFormHtml = isolvedHireReader.readHtml;
