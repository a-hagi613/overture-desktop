import type { Page } from "playwright-core";

import type { PortalQuestion } from "../portal/html-form.ts";
import type { FormFetcher } from "../portal/questions.ts";

import { readPortalFormQuestions } from "../portal/dom-form.ts";
import { readPortalFormHtml } from "../portal/html-form.ts";
import { readFormOverHttp } from "../portal/questions.ts";

/**
 * Recruitee's form reader (`docs/SPEC.md` §7.3, §8 step 2).
 *
 * Ported from Overture `0f52307d:src/server/pipeline/wave1a-forms.ts` (`RECRUITEE_LABELS`,
 * `recruiteeApplyUrl`, `readRecruiteeFormHtml`) and `src/server/dispatch/ats/recruitee.ts`. Recruitee serves
 * the form at `/o/{slug}`'s `/c/new` page, so prep reads that page over plain HTTP; the browser reader is the
 * fallback.
 */

export const RECRUITEE_FORM_SELECTOR =
  "form#offer-application-form, form#new_candidate, form[action*='/c/'], form[data-testid='application-form']";

export const RECRUITEE_LABELS: ReadonlyMap<string, string> = new Map([
  ["candidate[name]", "Full name"],
  ["candidate[email]", "Email"],
  ["candidate[phone]", "Phone"],
  ["candidate[location]", "Location"],
  ["candidate[linkedin]", "LinkedIn"],
  ["candidate[cv]", "Resume"],
  ["candidate[cover_letter]", "Cover letter"],
]);

const RECRUITEE_SKIPPED_NAMES: ReadonlySet<string> = new Set([
  "candidate[utm_source]",
]);

/**
 * The apply URL for one Recruitee posting: `/o/{slug}` becomes `/o/{slug}/c/new`.
 *
 * @param url A posting or apply URL, absolute.
 * @returns The apply URL, or null when the URL is not a Recruitee posting.
 */
export function recruiteeApplyUrl(url: string) {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname.replace(/\/+$/u, "");

    if (path.endsWith("/c/new")) {
      return `${parsed.origin}${path}${parsed.search}`;
    }

    if (!/\/o\/[^/]+$/u.test(path)) {
      return null;
    }

    return `${parsed.origin}${path}/c/new${parsed.search}`;
  } catch {
    return null;
  }
}

/**
 * The posting URL behind an apply URL, for boards whose application form is on the posting page itself.
 *
 * @param url A posting or apply URL, absolute.
 * @returns The posting URL, or null when the URL is not a Recruitee posting.
 */
export function recruiteePostingUrl(url: string) {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname.replace(/\/+$/u, "");

    if (path.endsWith("/c/new")) {
      return `${parsed.origin}${path.slice(0, -"/c/new".length)}${parsed.search}`;
    }

    return /\/o\/[^/]+$/u.test(path)
      ? `${parsed.origin}${path}${parsed.search}`
      : null;
  } catch {
    return null;
  }
}

/**
 * Recruitee's live controls that do not carry the label the applicant reads.
 *
 * The agreements block prints its text through a WYSIWYG node, so the parsed label is only the fieldset's
 * "Your personal data". The control is still the board's privacy-consent checkbox, and the plan must see it as
 * one (otherwise a required consent stays unanswered and the diff asks the user to review an untouched form).
 *
 * @param question One parsed control.
 * @returns The control with the label the plan can classify.
 */
function labelRecruiteeQuestion(question: PortalQuestion): PortalQuestion {
  const agreement =
    /\.agreements\.\d+\.consent$/u.test(question.fieldName) ||
    (question.fieldType === "checkbox" &&
      /agreement|consent|privacy|terms/iu.test(question.label));

  return agreement
    ? {
        ...question,
        fieldType: "checkbox",
        label: "I agree to the privacy policy and terms",
      }
    : question;
}

/**
 * Parses a Recruitee apply page from its HTML response.
 *
 * @param rawHtml The server-rendered apply page.
 * @returns The form read, or null when the page has no application form.
 */
export async function readRecruiteeFormHtml(rawHtml: string) {
  const read = await readPortalFormHtml(rawHtml, {
    labels: RECRUITEE_LABELS,
    path: "recruitee_html",
    skipNames: RECRUITEE_SKIPPED_NAMES,
  });

  return read.formLoaded
    ? { ...read, questions: read.questions.map(labelRecruiteeQuestion) }
    : null;
}

/**
 * Reads a Recruitee posting's form over HTTP.
 *
 * Recruitee serves the form on the posting itself for boards it hosts on the employer's own domain, and on the
 * posting's `/c/new` page for boards that still use the standalone candidate route. The posting is read first
 * because that is where the live form now lives; `/c/new` stays as the fallback for the older layout.
 *
 * @param applyUrl The posting or apply URL.
 * @param fetcher The HTTP function; tests pass a fixture-backed one.
 * @returns The parsed form, or null when the page could not be read.
 */
export async function fetchRecruiteeForm(
  applyUrl: string,
  fetcher?: FormFetcher,
): Promise<Awaited<ReturnType<typeof readRecruiteeFormHtml>>> {
  const posting = recruiteePostingUrl(applyUrl);

  if (posting !== null) {
    const read = await readFormOverHttp(
      posting,
      async (body) => await readRecruiteeFormHtml(body),
      fetcher,
    );

    if (read !== null) {
      return read;
    }
  }

  const url = recruiteeApplyUrl(applyUrl) ?? applyUrl;

  return await readFormOverHttp(
    url,
    async (body) => await readRecruiteeFormHtml(body),
    fetcher,
  );
}

/**
 * The browser fallback: reads Recruitee's rendered form controls.
 *
 * @param page The apply page the browser opened.
 * @returns The questions, with their labels, kinds, options and required flags.
 */
export async function readRecruiteeQuestions(page: Page) {
  return await readPortalFormQuestions(page, RECRUITEE_FORM_SELECTOR);
}
