/**
 * Paylocity's HTTP reader (`docs/SPEC.md` §8 step 2).
 *
 * Ported from Overture `0f52307d:src/server/dispatch/ats/paylocity.ts`: Paylocity's recruiting portal renders the
 * application form on its Apply page in the first HTML response, so prep reads it over HTTP. Employers may put a
 * candidate-account sign-in in front of the form; when they do, the form selector finds nothing and the adapter
 * fails closed instead of filling the sign-in form.
 */

import { createPortalHtmlReader } from "../portal/reader.ts";

/** The one Paylocity application container; a sign-in gate never matches it. */
export const PAYLOCITY_FORM_SELECTOR = "#appDetailDiv";

/** Paylocity's HTTP form read, keyed by its own path. */
export const paylocityReader = createPortalHtmlReader({ path: "paylocity" });

/**
 * Turns a Paylocity posting URL into its application route.
 *
 * @param url A details or apply URL.
 * @returns The apply URL, or null when the URL is not a Paylocity posting.
 */
export function paylocityApplyUrl(url: string) {
  let parsed: URL;

  try {
    parsed = new URL(url);
  } catch {
    return null;
  }

  const match = /^\/Recruiting\/Jobs\/(?:Details|Apply)\/(?<id>[^/]+)/u.exec(
    parsed.pathname,
  );

  const id = match?.groups?.["id"];

  if (id === undefined) {
    return null;
  }

  return `${parsed.origin}/Recruiting/Jobs/Apply/${encodeURIComponent(id)}`;
}

/**
 * Reads a Paylocity apply page's form from its first HTML response.
 *
 * @param rawHtml The apply page HTML.
 * @returns The form's questions, whether a form was found, and any control the read cannot fill.
 */
export const readPaylocityFormHtml = paylocityReader.readHtml;
