/**
 * Paylocity's HTTP reader (`docs/SPEC.md` §8 step 2).
 *
 * Ported from Overture `0f52307d:src/server/dispatch/ats/paylocity.ts`: Paylocity's recruiting portal renders the
 * application form on its Apply page in the first HTML response, so prep reads it over HTTP. Employers may put a
 * candidate-account sign-in in front of the form; when they do, the form selector finds nothing and the adapter
 * fails closed instead of filling the sign-in form.
 */

import { createPortalHtmlReader } from "../portal/reader.ts";

/** The one Paylocity application form; a sign-in gate never matches it. */
export const PAYLOCITY_FORM_SELECTOR =
  "form#applicationForm, form[data-testid='apply-form'], form#application-form";

/** Paylocity's HTTP form read, keyed by its own path. */
export const paylocityReader = createPortalHtmlReader({ path: "paylocity" });

/**
 * Reads a Paylocity apply page's form from its first HTML response.
 *
 * @param rawHtml The apply page HTML.
 * @returns The form's questions, whether a form was found, and any control the read cannot fill.
 */
export const readPaylocityFormHtml = paylocityReader.readHtml;
