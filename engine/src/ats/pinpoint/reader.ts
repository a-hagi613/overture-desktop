import type { SignedPortalFormRead } from "../portal/html-form.ts";
import type { FormFetcher } from "../portal/questions.ts";

import {
  readPortalFormHtml,
  signedPortalFormRead,
} from "../portal/html-form.ts";
import { fetchFormPage, readFormOverHttp } from "../portal/questions.ts";

/**
 * The Pinpoint HTTP reader (`docs/SPEC.md` §7.3, §8 step 2).
 *
 * Ported from Overture `0f52307d:src/server/pipeline/wave1a-forms.ts`. Pinpoint serves the posting at
 * `/postings/{uuid}` and the application form at `/postings/{uuid}/applications/new`, server-rendered with Rails'
 * `application_form[application][…]` control names, so the form is readable without a browser.
 */

/** Pinpoint's one application form on the applications/new page; two roots fail closed. */
export const PINPOINT_FORM_SELECTOR =
  "form#application-form, form.application-form, form[data-testid='application-form'], form#new_application";

/** Pinpoint's Rails control names, mapped to the labels a person reads. */
export const PINPOINT_LABELS: ReadonlyMap<string, string> = new Map([
  ["application_form[application][first_name]", "First name"],
  ["application_form[application][last_name]", "Last name"],
  ["application_form[application][email]", "Email"],
  ["application_form[application][phone]", "Phone"],
  ["application_form[application][linkedin_url]", "LinkedIn"],
  ["application_form[application][cv]", "Resume"],
  ["application_form[application][cover_letter]", "Cover letter"],
]);

/**
 * Pinpoint serves the posting at `/postings/{uuid}` and the form at
 * `/postings/{uuid}/applications/new`, keeping the locale path segment.
 *
 * @param url A posting or apply URL, absolute.
 * @returns The apply URL, or null when the URL is not a Pinpoint posting.
 */
export function pinpointApplyUrl(url: string) {
  let parsed: URL;

  try {
    parsed = new URL(url);
  } catch {
    return null;
  }

  const segments = parsed.pathname
    .split("/")
    .filter((segment) => segment !== "")
    .map((segment) => decodeURIComponent(segment));

  const postingsIndex = segments.indexOf("postings");
  const id = postingsIndex === -1 ? undefined : segments[postingsIndex + 1];

  if (postingsIndex === -1 || id === undefined) {
    return null;
  }

  const prefix = segments
    .slice(0, postingsIndex)
    .map((segment) => `/${encodeURIComponent(segment)}`)
    .join("");

  return `${parsed.origin}${prefix}/postings/${encodeURIComponent(id)}/applications/new`;
}

/**
 * Reads a Pinpoint application page's form from its server-rendered HTML.
 *
 * @param html The apply page's first HTML response.
 * @returns The form's questions, its signature and the controls it cannot fill.
 */
export async function readPinpointFormHtml(
  html: string,
): Promise<SignedPortalFormRead> {
  return signedPortalFormRead(
    await readPortalFormHtml(html, {
      labels: PINPOINT_LABELS,
      path: "pinpoint_html",
    }),
  );
}

/**
 * Reads a Pinpoint posting's form over HTTP from its application page.
 *
 * @param postingUrl The posting URL.
 * @param fetcher The HTTP function; tests pass a fixture-backed one.
 * @returns The form, or null when the board answered with an error or without a form.
 */
export async function fetchPinpointForm(
  postingUrl: string,
  fetcher: FormFetcher = fetchFormPage,
) {
  const url = pinpointApplyUrl(postingUrl) ?? postingUrl;

  return await readFormOverHttp(url, readPinpointFormHtml, fetcher);
}
