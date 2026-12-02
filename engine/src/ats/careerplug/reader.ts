/**
 * CareerPlug's HTTP reader (`docs/SPEC.md` §8 step 2).
 *
 * Ported from Overture `0f52307d:src/server/dispatch/ats/careerplug.ts`: CareerPlug renders the application as a
 * Rails `new_application` form in the page response, so its fields are read over HTTP. The id is the stable
 * anchor and the data-testid form covers the newer layout; a bare `form` fallback is deliberately absent so a
 * decoy form fails closed instead of being filled.
 */

import { createPortalHtmlReader } from "../portal/reader.ts";

/** The one CareerPlug application form. */
export const CAREERPLUG_FORM_SELECTOR =
  "form#new_application, form#new_app, form[data-testid='application-form']";

/** CareerPlug's HTTP form read, keyed by its own path. */
export const careerplugReader = createPortalHtmlReader({ path: "careerplug" });

/**
 * Reads a CareerPlug apply page's form from its first HTML response.
 *
 * @param rawHtml The apply page HTML.
 * @returns The form's questions, whether a form was found, and any control the read cannot fill.
 */
export const readCareerplugFormHtml = careerplugReader.readHtml;
