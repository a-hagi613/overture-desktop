/**
 * The HTTP read behind a hosted form (`docs/SPEC.md` §8 step 2).
 *
 * Prep fetches the board's apply page, or its form endpoint, without opening a browser, parses the fields with
 * the board's own read, and hands the planner a `FormPlan`. A read that could not see the form reports
 * `unavailable`; the caller then moves to the browser read, and an unreadable form is never treated as empty.
 */

import type {
  FormField,
  FormPlan,
  FormRead,
  FormReadPath,
} from "../../prep/form.ts";
import type { HttpSend } from "../../prep/http.ts";

import type {
  PortalFormRead,
  PortalFormReadOptions,
  PortalQuestion,
} from "./html-form.ts";
import { readPortalFormHtml } from "./html-form.ts";

/**
 * Flattens a form read into the planner's fields, in page order.
 *
 * @param questions The controls the read found.
 * @returns One answerable field per control, with its stable id and place in the form.
 */
export function portalFields(
  questions: readonly PortalQuestion[],
): FormField[] {
  return questions.map((question, position) => ({
    fieldId: question.fieldName,
    fieldName: question.fieldName,
    label: question.label,
    fieldType: question.fieldType,
    required: question.required,
    options: [...question.options],
    position,
  }));
}

/**
 * Turns one board read into the planner's outcome.
 *
 * @param read The board's parsed form response.
 * @returns The plan, or `unavailable` when the response carried no form.
 */
export function portalFormRead(
  read: Pick<PortalFormRead, "formLoaded" | "path" | "questions">,
): FormRead {
  if (!read.formLoaded) {
    return {
      kind: "unavailable",
      detail: `${read.path} carried no application form`,
    };
  }

  return portalQuestionsRead(read.questions);
}

/**
 * Turns one board's parsed questions into the planner's outcome.
 *
 * @param questions The controls a board's JSON or JavaScript payload described.
 * @param readPath Where the questions came from; the HTTP read unless the board needed a browser.
 * @returns The plan for those questions, ready to answer and cache.
 */
export function portalQuestionsRead(
  questions: readonly PortalQuestion[],
  readPath: FormReadPath = "ats_http_reader",
): FormRead {
  const plan: FormPlan = {
    readPath,
    fields: portalFields(questions),
  };

  return { kind: "questions", plan };
}

/** A board's HTML form read, bound to its own label dictionary and read path. */
export interface PortalHtmlReader {
  readHtml: (rawHtml: string) => Promise<PortalFormRead>;
  fetchForm: (input: { send: HttpSend; url: string }) => Promise<FormRead>;
}

/**
 * Binds the shared HTML read to one board.
 *
 * @param options The board's read path, label dictionary and skipped control names.
 * @returns The board's reader, over raw HTML or over its apply URL.
 */
export function createPortalHtmlReader(
  options: PortalFormReadOptions,
): PortalHtmlReader {
  return {
    readHtml: async (rawHtml) => await readPortalFormHtml(rawHtml, options),
    fetchForm: async (input) =>
      await readPortalFormFromUrl({ ...input, options }),
  };
}

/**
 * Fetches one board's apply page and reads its form over HTTP.
 *
 * @param input The HTTP function, the apply URL and the board's read options.
 * @returns The plan, or the reason the form could not be read.
 */
export async function readPortalFormFromUrl(input: {
  send: HttpSend;
  url: string;
  options: PortalFormReadOptions;
}): Promise<FormRead> {
  let response: Response;

  try {
    response = await input.send(input.url, {
      method: "GET",
      redirect: "follow",
      headers: { accept: "text/html" },
    });
  } catch {
    return {
      kind: "unavailable",
      detail: `${input.options.path} could not be reached`,
    };
  }

  if (!response.ok) {
    return {
      kind: "unavailable",
      detail: `${input.options.path} answered HTTP ${String(response.status)}`,
    };
  }

  let rawHtml: string;

  try {
    rawHtml = await response.text();
  } catch {
    return {
      kind: "unavailable",
      detail: `${input.options.path} could not be read`,
    };
  }

  const gate = input.options.gateFor?.(rawHtml, input.url);

  if (gate !== null && gate !== undefined) {
    return { detail: gate.detail, gate, kind: "person_required" };
  }

  return portalFormRead(await readPortalFormHtml(rawHtml, input.options));
}
