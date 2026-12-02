/**
 * Softgarden's HTTP reader (`docs/SPEC.md` §8 step 2).
 *
 * Ported from Overture `0f52307d:src/server/pipeline/wave1a-forms.ts`: Softgarden renders the application form on
 * its `/job/{id}/apply` page in the first HTML response, and the posting pages carry `l` for the page language.
 * Its label dictionary keeps the German/English control names from leaking into user-facing questions.
 */

import { createPortalHtmlReader } from "../portal/reader.ts";

/** The one Softgarden application form; the posting page and any newsletter form are never touched. */
export const SOFTGARDEN_FORM_SELECTOR =
  "form[action*='applicationForm'], form#application-form, form.application-form, form[data-testid='application-form'], form#apply-form";

/** Softgarden's canonical labels, keyed by the control name it prints. */
export const SOFTGARDEN_LABELS: ReadonlyMap<string, string> = new Map([
  ["first_name", "First name"],
  ["last_name", "Last name"],
  ["email", "Email"],
  ["email_address", "Email"],
  ["phone", "Phone"],
  ["phone_number", "Phone"],
  ["street", "Street"],
  ["city", "City"],
  ["country", "Country"],
  ["message", "Message"],
  ["cover_letter", "Cover letter"],
  ["resume", "Resume"],
  ["cv", "Resume"],
]);

/**
 * Turns a Softgarden posting URL into its real apply step.
 *
 * A live posting's apply link goes to `jobdb.softgarden.de` (`applyonline/click?jp=<id>`), which redirects to the
 * tenant's `apply-choice` page and then, in the browser, to the guest application form. The old
 * `/<tenant>/job/<id>/apply` route no longer carries a form for a live posting.
 *
 * @param url A posting URL.
 * @returns The apply URL, or null when the URL is not a Softgarden tenant posting.
 */
export function softgardenApplyUrl(url: string) {
  let parsed: URL;

  try {
    parsed = new URL(url);
  } catch {
    return null;
  }

  if (!parsed.hostname.endsWith(".softgarden.io")) {
    return null;
  }

  const match = /^\/job\/(?<id>[^/?]+)(?:\/[^/]*)*\/?$/u.exec(parsed.pathname);
  const jobId = match?.groups?.["id"];

  if (jobId === undefined) {
    return null;
  }

  const language = parsed.searchParams.get("l");
  const suffix = language === null ? "" : `&l=${encodeURIComponent(language)}`;

  return `https://jobdb.softgarden.de/jobdb/public/jobposting/applyonline/click?jp=${encodeURIComponent(jobId)}${suffix}`;
}

/** Softgarden's HTTP form read, keyed by its own path. */
export const softgardenReader = createPortalHtmlReader({
  labels: SOFTGARDEN_LABELS,
  path: "softgarden",
});

/**
 * Reads a Softgarden apply page's form from its first HTML response.
 *
 * @param rawHtml The apply page HTML.
 * @returns The form's questions, whether a form was found, and any control the read cannot fill.
 */
export const readSoftgardenFormHtml = softgardenReader.readHtml;
