import type { Page } from "playwright-core";

import type { PortalQuestion } from "../portal/html-form.ts";
import type { FormFetcher } from "../portal/questions.ts";

import { readPortalFormQuestions } from "../portal/dom-form.ts";
import { readPortalFormHtml } from "../portal/html-form.ts";
import { readFormOverHttp } from "../portal/questions.ts";

/**
 * Teamtailor's form reader (`docs/SPEC.md` §7.3, §8 step 2).
 *
 * Ported from Overture `0f52307d:src/server/pipeline/wave1a-forms.ts` (`TEAMTAILOR_LABELS`,
 * `teamtailorApplyUrl`, `readTeamtailorFormHtml`) and `src/server/dispatch/ats/teamtailor.ts`. Teamtailor
 * serves the form at the posting's `/applications/new` page, so prep reads that page over plain HTTP; the
 * browser reader is the fallback.
 */

export const TEAMTAILOR_FORM_SELECTOR =
  "form#new_candidate, form#job-application-form, form#application_form, form[action*='/applications'], form[data-testid='application-form'], form:has(input[name='candidate[first_name]']):has(input[name='candidate[email]'])";

export const TEAMTAILOR_LABELS: ReadonlyMap<string, string> = new Map([
  ["candidate[first_name]", "First name"],
  ["candidate[last_name]", "Last name"],
  ["candidate[email]", "Email"],
  ["candidate[phone]", "Phone"],
  ["candidate[location]", "Location"],
  ["candidate[linkedin]", "LinkedIn"],
  ["candidate[resume]", "Resume"],
  ["candidate[cover_letter]", "Cover letter"],
  ["candidate[consent]", "Privacy policy"],
]);

const TEAMTAILOR_SKIPPED_NAMES: ReadonlySet<string> = new Set([
  "candidate[utm_source]",
  "candidate[website_url]",
]);

/**
 * The apply URL for one Teamtailor posting: `/jobs/{id}` becomes `/jobs/{id}/applications/new`.
 *
 * @param url A posting or apply URL, absolute.
 * @returns The apply URL, or null when the URL is not a Teamtailor posting.
 */
export function teamtailorApplyUrl(url: string) {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname.replace(/\/+$/u, "");

    if (path.endsWith("/applications/new")) {
      return `${parsed.origin}${path}${parsed.search}`;
    }

    if (!/\/jobs\/[^/]+$/u.test(path)) {
      return null;
    }

    return `${parsed.origin}${path}/applications/new${parsed.search}`;
  } catch {
    return null;
  }
}

/**
 * Teamtailor's live controls whose printed label is not the question the plan reads.
 *
 * The resume upload is a Dropzone widget: the visible file input has no name, and the control the page posts is
 * the hidden `candidate[resume_remote_url]` beside it, so the read must describe that slot as the resume file or
 * the plan asks a text field to hold a file. The privacy checkbox's own label is built from the policy text and
 * reads as a consent.
 *
 * @param question One parsed control.
 * @returns The control with the kind and label the plan can act on.
 */
function labelTeamtailorQuestion(question: PortalQuestion): PortalQuestion {
  if (question.fieldName === "candidate[resume_remote_url]") {
    return {
      ...question,
      fieldType: "file",
      label: "Resume",
      options: [],
      required: true,
    };
  }

  if (question.fieldName === "candidate[consent_given]") {
    return {
      ...question,
      fieldType: "checkbox",
      label: "I agree to the privacy policy and terms",
      required: true,
    };
  }

  return question;
}

/**
 * Parses a Teamtailor apply page from its HTML response.
 *
 * @param rawHtml The server-rendered apply page.
 * @returns The form read, or null when the page has no application form.
 */
export async function readTeamtailorFormHtml(rawHtml: string) {
  const read = await readPortalFormHtml(rawHtml, {
    labels: TEAMTAILOR_LABELS,
    path: "teamtailor_html",
    skipNames: TEAMTAILOR_SKIPPED_NAMES,
  });

  return read.formLoaded
    ? {
        ...read,
        questions: read.questions
          .filter(
            (question) =>
              question.fieldName !== "candidate_resume_remote_url" &&
              question.fieldName !== "candidate_file_remote_url" &&
              question.fieldName !== "candidate[file_remote_url]" &&
              question.fieldName !== "range-custom_number",
          )
          .map((question) => labelTeamtailorQuestion(question)),
      }
    : null;
}

/**
 * Reads a Teamtailor posting's form over HTTP.
 *
 * @param applyUrl The posting or apply URL.
 * @param fetcher The HTTP function; tests pass a fixture-backed one.
 * @returns The parsed form, or null when the page could not be read.
 */
export async function fetchTeamtailorForm(
  applyUrl: string,
  fetcher?: FormFetcher,
): Promise<Awaited<ReturnType<typeof readTeamtailorFormHtml>>> {
  const url = teamtailorApplyUrl(applyUrl) ?? applyUrl;

  return await readFormOverHttp(
    url,
    async (body) => await readTeamtailorFormHtml(body),
    fetcher,
  );
}

/**
 * The browser fallback: reads Teamtailor's rendered form controls.
 *
 * @param page The apply page the browser opened.
 * @returns The questions, with their labels, kinds, options and required flags.
 */
export async function readTeamtailorQuestions(page: Page) {
  return await readPortalFormQuestions(page, TEAMTAILOR_FORM_SELECTOR);
}
