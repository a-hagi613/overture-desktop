import type { Page } from "playwright-core";

import type { FormFetcher } from "../portal/questions.ts";

import { readPortalFormHtml } from "../portal/html-form.ts";
import { readFormOverHttp } from "../portal/questions.ts";

/**
 * Personio's form reader (`docs/SPEC.md` §7.3, §8 step 2).
 *
 * Ported from Overture `0f52307d:src/server/pipeline/personio-form.ts`: Personio renders the whole
 * application form on its `/job/{id}/apply` page, so prep reads it over plain HTTP. Every control is named by
 * its id, and documents are `documents.<category>`; the employer's own questions are `custom_attribute_<n>`.
 */

export const PERSONIO_FORM_SELECTOR = "form:has(input[name^='documents.'])";

export const PERSONIO_STANDARD_LABELS: ReadonlyMap<string, string> = new Map([
  ["first_name", "First name"],
  ["last_name", "Last name"],
  ["email", "Email"],
  ["phone", "Phone"],
  ["available_from", "Earliest start date"],
  ["salary_expectations", "Salary expectations"],
  ["salary_expectation", "Salary expectations"],
  ["gender", "Gender"],
  ["birthday", "Birthday"],
  ["location", "Location"],
  ["current_title", "Current job title"],
  ["current_job_title", "Current job title"],
  ["current_employer", "Current employer"],
  ["linkedin", "LinkedIn"],
  ["linkedin_url", "LinkedIn"],
  ["website", "Website"],
  ["years_of_experience", "Years of experience"],
]);

export const PERSONIO_DOCUMENT_LABELS: ReadonlyMap<string, string> = new Map([
  ["documents.cv", "Resume"],
  ["documents.cover-letter", "Cover letter"],
  ["documents.cover_letter", "Cover letter"],
  ["documents.other", "Other document"],
  ["documents.employment-reference", "Employment reference"],
  ["documents.certificate", "Certificate"],
  ["documents.work-sample", "Work sample"],
]);

const PERSONIO_LABELS: ReadonlyMap<string, string> = new Map([
  ...PERSONIO_STANDARD_LABELS,
  ...PERSONIO_DOCUMENT_LABELS,
]);

const PERSONIO_SKIPPED_NAMES: ReadonlySet<string> = new Set([
  "authenticity_token",
]);

/** Personio's confirmation copy, in the languages its European boards use. */
export const PERSONIO_CONFIRMATION: readonly string[] = [
  String.raw`(?:thank you|thanks) for (?:applying|your application|your interest|your submission)`,
  String.raw`application (?:has been |was )?(?:successfully )?(?:submitted|received|sent)`,
  String.raw`we(?:['’]?ve| have) received your application`,
  String.raw`vielen dank für (?:ihre|deine) bewerbung`,
  String.raw`bewerbung (?:wurde )?(?:erfolgreich )?(?:gesendet|eingegangen|erhalten)`,
];

/**
 * The apply page for a Personio posting: `/job/{id}` becomes `/job/{id}/apply`, keeping the language.
 *
 * @param url A posting or apply URL, absolute.
 * @returns The apply URL, or null when the URL is not a Personio posting.
 */
export function personioApplyUrl(url: string) {
  try {
    const parsed = new URL(url);

    const match = /^\/job\/(?<id>\d+)(?:\/apply)?\/?$/u.exec(parsed.pathname);

    if (match?.groups?.["id"] === undefined) {
      return null;
    }

    const language = parsed.searchParams.get("language");

    const query =
      language === null ? "" : `?language=${encodeURIComponent(language)}`;

    return `${parsed.origin}/job/${match.groups["id"]}/apply${query}`;
  } catch {
    return null;
  }
}

/**
 * Parses a Personio apply page from its HTML response.
 *
 * @param rawHtml The server-rendered apply page.
 * @returns The form read, or null when the page has no application form.
 */
export async function readPersonioFormHtml(rawHtml: string) {
  const read = await readPortalFormHtml(rawHtml, {
    labels: PERSONIO_LABELS,
    path: "personio_html",
    skipNames: PERSONIO_SKIPPED_NAMES,
  });

  return read.formLoaded ? read : null;
}

/**
 * Reads a Personio posting's form over HTTP.
 *
 * @param applyUrl The posting or apply URL.
 * @param fetcher The HTTP function; tests pass a fixture-backed one.
 * @returns The parsed form, or null when the page could not be read.
 */
export async function fetchPersonioForm(
  applyUrl: string,
  fetcher?: FormFetcher,
): Promise<Awaited<ReturnType<typeof readPersonioFormHtml>>> {
  const url = personioApplyUrl(applyUrl) ?? applyUrl;

  return await readFormOverHttp(
    url,
    async (body) => await readPersonioFormHtml(body),
    fetcher,
  );
}

/**
 * The browser fallback: parses the one rendered Personio form's own markup.
 *
 * @param page The apply page the browser opened.
 * @returns The questions, with their labels, kinds, options and required flags.
 */
export async function readPersonioQuestions(page: Page) {
  const forms = page.locator(PERSONIO_FORM_SELECTOR);

  if ((await forms.count()) !== 1) {
    return [];
  }

  const html = await forms.first().evaluate((element) => element.outerHTML);
  const read = await readPersonioFormHtml(html);

  return read?.questions ?? [];
}
