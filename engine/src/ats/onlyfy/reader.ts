/**
 * onlyfy's HTTP reader (`docs/SPEC.md` §8 step 2).
 *
 * Ported from Overture `0f52307d:src/server/dispatch/ats/onlyfy.ts`: onlyfy renders its guest application form as
 * one hosted HTML form in the page response, and the form's own id is the anchor, so a page with a second form
 * fails closed.
 */

import { createPortalHtmlReader } from "../portal/reader.ts";

/** The one onlyfy guest application form. */
export const ONLYFY_FORM_SELECTOR = "form#onlyfy-application-form";

/** onlyfy's HTTP form read, keyed by its own path. */
export const onlyfyReader = createPortalHtmlReader({ path: "onlyfy" });

/**
 * Reads an onlyfy apply page's form from its first HTML response.
 *
 * @param rawHtml The apply page HTML.
 * @returns The form's questions, whether a form was found, and any control the read cannot fill.
 */
export const readOnlyfyFormHtml = onlyfyReader.readHtml;
