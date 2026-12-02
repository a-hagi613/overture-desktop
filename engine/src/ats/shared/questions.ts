import { createHash } from "node:crypto";

import type { QuestionFieldType } from "../greenhouse/forms/types.ts";

/**
 * The question shape every bundle-A reader returns (`docs/SPEC.md` §8 step 2).
 *
 * Prep turns these into answerable fields; the filler and verifier later read the same names and labels off the
 * live form. Keeping one shape means a family only owns its read path, never a second vocabulary.
 */
export interface ReadFormQuestion {
  /** The control name the page posts. */
  fieldName: string;
  /** The question text a person reads. */
  label: string;
  fieldType: QuestionFieldType;
  required: boolean;
  /** The options an option control offers, in page order. */
  options: string[];
}

/** The form read paths bundle A adds to the engine. */
export const BUNDLE_A_READ_PATHS = [
  "lever_html",
  "ashby_graphql",
  "workable_form",
  "smartrecruiters_html",
  "teamtailor_html",
  "recruitee_html",
  "personio_html",
] as const;

export type BundleAReadPath = (typeof BUNDLE_A_READ_PATHS)[number];

/**
 * A stable signature of one form's control names, namespaced by the read path so two boards that reuse a name
 * never share a cached plan.
 *
 * @param path The read path the questions came from.
 * @param questions The questions read from the form.
 * @returns A short SHA-256 over the sorted field names.
 */
export function formSignatureForQuestions(
  path: string,
  questions: readonly Pick<ReadFormQuestion, "fieldName">[],
): string {
  return createHash("sha256")
    .update(
      `${path}\n${questions
        .map((question) => question.fieldName)
        .toSorted()
        .join("\n")}`,
    )
    .digest("hex")
    .slice(0, 16);
}

/** A response a family reader inspects without turning a transport error into an empty form. */
export interface FormHttpResponse {
  status: number;
  /** The final URL after redirects. */
  url: string;
  body: string;
}

/** The HTTP function a family reader uses; tests pass a fixture-backed one. */
export type FormFetcher = (
  url: string,
  init?: RequestInit,
) => Promise<FormHttpResponse>;

/** The user agent prep's read-only form fetches send (`docs/SPEC.md` §7.1). */
export const FORM_READ_USER_AGENT =
  "Overture/1.0 (application preparation; read-only form read)";

const READ_TIMEOUT_MS = 15_000;

/**
 * Fetches a form page with a bounded timeout, returning the body rather than throwing on a non-2xx answer.
 *
 * @param url The page to read.
 * @param init Extra request options, for example a JSON POST body.
 * @returns The status, final URL and body.
 */
export const fetchFormPage: FormFetcher = async (url, init = {}) => {
  const headers = new Headers(init.headers);

  if (!headers.has("user-agent")) {
    headers.set("user-agent", FORM_READ_USER_AGENT);
  }

  const response = await fetch(url, {
    ...init,
    headers,
    signal: AbortSignal.timeout(READ_TIMEOUT_MS),
  });

  return {
    body: await response.text(),
    status: response.status,
    url: response.url,
  };
};

/**
 * Reads one family's form over HTTP, returning null when the page or API cannot be read.
 *
 * @param url The URL to read.
 * @param parse The family parser.
 * @param fetcher The HTTP function.
 * @returns The parsed read, or null when the request failed or the body was not that family's form.
 */
export async function readFormOverHttp<T>(
  url: string,
  parse: (body: string) => T | null | Promise<T | null>,
  fetcher: FormFetcher = fetchFormPage,
): Promise<T | null> {
  let response: FormHttpResponse;

  try {
    response = await fetcher(url);
  } catch {
    return null;
  }

  if (response.status !== 200) {
    return null;
  }

  return await parse(response.body);
}
