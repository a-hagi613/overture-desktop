import type { SignedPortalFormRead } from "../portal/html-form.ts";
import type { FormFetcher } from "../shared/questions.ts";

import {
  readPortalFormHtml,
  signedPortalFormRead,
} from "../portal/html-form.ts";
import { fetchFormPage, readFormOverHttp } from "../shared/questions.ts";

/**
 * The JazzHR HTTP reader (`docs/SPEC.md` §7.3, §8 step 2).
 *
 * Ported from Overture `0f52307d:src/server/pipeline/hosted-form.ts`. JazzHR serves its application form in the
 * first HTML response of the posting's `/apply/{token}/{slug}` page, with the employer's own labels on the
 * `resumator-*` controls, so the form is readable without a browser.
 */

/** JazzHR's application form: the classic, live and data-testid layouts. No bare `form` fallback. */
export const JAZZHR_FORM_SELECTOR =
  "form#application-form, form[data-testid='application-form'], form#form_submit_new_resume";

/** The control names JazzHR never treats as questions. */
const SKIPPED_NAMES: ReadonlySet<string> = new Set([
  "form_id",
  "dv_deputy",
  "uploaded-file",
  "MAX_FILE_SIZE",
  "resumator-subdomain-value",
  "resumator-tags-value",
  "resumator-sfdc-id",
  "resumator-application-id",
  "resumator-job-value",
  "resumator-source-value",
  "resumator-recruiter-value",
]);

/**
 * Reads a JazzHR application page's form from its server-rendered HTML.
 *
 * @param html The apply page's first HTML response.
 * @returns The form's questions, its signature and the controls it cannot fill.
 */
export async function readJazzhrFormHtml(
  html: string,
): Promise<SignedPortalFormRead> {
  return signedPortalFormRead(
    await readPortalFormHtml(html, {
      path: "jazzhr_html",
      skipNames: SKIPPED_NAMES,
    }),
  );
}

/**
 * Reads a JazzHR posting's form over HTTP.
 *
 * @param postingUrl The posting's apply URL.
 * @param fetcher The HTTP function; tests pass a fixture-backed one.
 * @returns The form, or null when the board answered with an error or without a form.
 */
export async function fetchJazzhrForm(
  postingUrl: string,
  fetcher: FormFetcher = fetchFormPage,
) {
  return await readFormOverHttp(postingUrl, readJazzhrFormHtml, fetcher);
}
