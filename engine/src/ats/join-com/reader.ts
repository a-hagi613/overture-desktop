/**
 * JOIN's HTTP reader (`docs/SPEC.md` §8 step 2).
 *
 * Ported from Overture `0f52307d:src/server/pipeline/wave1a-forms.ts`: JOIN serves the posting at
 * `/companies/{company}/{id}` and the form at its `/apply` suffix, in the first HTML response. The label
 * dictionary covers JOIN's camelCase control names, and its anti-bot tokens are never questions.
 */

import { createPortalHtmlReader } from "../portal/reader.ts";

/** The one JOIN application form; the posting's other controls are never touched. */
export const JOIN_COM_FORM_SELECTOR =
  "form#application-form, form.application-form, form[data-testid='application-form'], form#apply-form";

/** JOIN's canonical labels, keyed by the control name it prints. */
export const JOIN_COM_LABELS: ReadonlyMap<string, string> = new Map([
  ["firstName", "First name"],
  ["first_name", "First name"],
  ["lastName", "Last name"],
  ["last_name", "Last name"],
  ["email", "Email"],
  ["phone", "Phone"],
  ["phoneNumber", "Phone"],
  ["linkedin", "LinkedIn"],
  ["linkedinUrl", "LinkedIn"],
  ["website", "Website"],
  ["message", "Message"],
  ["coverLetter", "Cover letter"],
  ["cover_letter", "Cover letter"],
  ["resume", "Resume"],
  ["cv", "Resume"],
]);

const JOIN_COM_SKIPPED_NAMES: ReadonlySet<string> = new Set([
  "recaptchaToken",
  "g-recaptcha-response",
]);

/**
 * Turns a JOIN posting URL into its apply form URL.
 *
 * @param url A posting or apply URL.
 * @returns The apply URL, or null when the URL is not a JOIN posting.
 */
export function joinComApplyUrl(url: string) {
  let parsed: URL;

  try {
    parsed = new URL(url);
  } catch {
    return null;
  }

  const path = parsed.pathname.replace(/\/+$/u, "");

  if (!/^\/companies\/[^/]+\/[^/]+(?:\/apply)?$/u.test(path)) {
    return null;
  }

  return `${parsed.origin}${path.endsWith("/apply") ? path : `${path}/apply`}${parsed.search}`;
}

/** JOIN's HTTP form read, keyed by its own path. */
export const joinComReader = createPortalHtmlReader({
  labels: JOIN_COM_LABELS,
  path: "join_com",
  skipNames: JOIN_COM_SKIPPED_NAMES,
});

/**
 * Reads a JOIN apply page's form from its first HTML response.
 *
 * @param rawHtml The apply page HTML.
 * @returns The form's questions, whether a form was found, and any control the read cannot fill.
 */
export const readJoinComFormHtml = joinComReader.readHtml;
