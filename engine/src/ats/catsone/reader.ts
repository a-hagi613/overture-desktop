/**
 * CATS's HTTP reader (`docs/SPEC.md` §8 step 2).
 *
 * Ported from Overture `0f52307d:src/server/dispatch/ats/catsone.ts`: CATS renders its guest application form with
 * a data marker in the page response, so prep reads it over HTTP. A page with a second form fails closed.
 */

import { createPortalHtmlReader } from "../portal/reader.ts";

/** The one CATS guest application form. */
export const CATSONE_FORM_SELECTOR =
  "form#application, form[data-catsone-apply='true']";

/**
 * The apply URL for one CATS posting: the job page's `/apply` route carries the form.
 *
 * @param url A posting or apply URL.
 * @returns The apply URL, or null when the URL is not a CATS posting.
 */
export function catsoneApplyUrl(url: string) {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname.replace(/\/+$/u, "");

    if (path.endsWith("/apply")) {
      return `${parsed.origin}${path}${parsed.search}`;
    }

    if (!/\/careers\/[^/]+\/jobs\/[^/]+$/u.test(path)) {
      return null;
    }

    return `${parsed.origin}${path}/apply${parsed.search}`;
  } catch {
    return null;
  }
}

/** CATS's HTTP form read, keyed by its own path. */
export const catsoneReader = createPortalHtmlReader({ path: "catsone" });

/**
 * Reads a CATS apply page's form from its first HTML response.
 *
 * @param rawHtml The apply page HTML.
 * @returns The form's questions, whether a form was found, and any control the read cannot fill.
 */
export const readCatsoneFormHtml = catsoneReader.readHtml;
