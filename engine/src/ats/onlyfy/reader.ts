/**
 * onlyfy's HTTP reader (`docs/SPEC.md` §8 step 2).
 *
 * Ported from Overture `0f52307d:src/server/dispatch/ats/onlyfy.ts`: onlyfy renders its guest application form as
 * one hosted HTML form in the page response, and the form's own id is the anchor, so a page with a second form
 * fails closed.
 */

import { createPortalHtmlReader } from "../portal/reader.ts";

/** The one onlyfy guest application form; the posting page has no form of its own. */
export const ONLYFY_FORM_SELECTOR =
  "form:has(input[name='personal_details[first_name]']), form.space-y-6, form#onlyfy-application-form";

/** onlyfy's HTTP form read, keyed by its own path. */
export const onlyfyReader = createPortalHtmlReader({ path: "onlyfy" });

/**
 * Turns an onlyfy posting URL into the application form route.
 *
 * The posting page hosts the job copy in an iframe and its "Apply" link goes to `/application/apply/<handle>`;
 * that route redirects to the locale-prefixed form. The page has no form of its own in the first response.
 *
 * @param url A posting, iframe or apply URL.
 * @returns The application URL, or null when the URL is not an onlyfy posting.
 */
export function onlyfyApplyUrl(url: string) {
  let parsed: URL;

  try {
    parsed = new URL(url);
  } catch {
    return null;
  }

  if (!parsed.hostname.endsWith(".onlyfy.jobs")) {
    return null;
  }

  const match =
    /^\/job\/show\/(?<handle>[^/]+)/u.exec(parsed.pathname) ??
    /^(?:\/[a-z]{2})?\/job\/(?<handle>[^/]+)/u.exec(parsed.pathname);

  const handle = match?.groups?.["handle"];

  if (handle === undefined) {
    return null;
  }

  return `${parsed.origin}/application/apply/${encodeURIComponent(handle)}`;
}

/**
 * Reads an onlyfy apply page's form from its first HTML response.
 *
 * @param rawHtml The apply page HTML.
 * @returns The form's questions, whether a form was found, and any control the read cannot fill.
 */
export const readOnlyfyFormHtml = onlyfyReader.readHtml;
