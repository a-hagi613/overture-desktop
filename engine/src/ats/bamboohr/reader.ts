import { z } from "zod";

import type { QuestionFieldType } from "../greenhouse/forms/types.ts";
import type {
  PortalQuestion,
  SignedPortalFormRead,
} from "../portal/html-form.ts";
import type { FormFetcher, FormHttpResponse } from "../portal/questions.ts";

import { parseJsonValue } from "../greenhouse/reader.ts";
import {
  readPortalFormHtml,
  signedPortalFormRead,
} from "../portal/html-form.ts";
import { fetchFormPage } from "../portal/questions.ts";

/**
 * The BambooHR HTTP reader (`docs/SPEC.md` §7.3, §8 step 2).
 *
 * Ported from Overture `0f52307d:src/server/pipeline/ats-json-forms.ts` and `wave1a-forms.ts`. A BambooHR posting
 * renders its application form in the careers page, and the same fields are published as JSON by the posting's
 * `/careers/{id}/detail` endpoint. Prep reads the JSON first because it carries the employer's custom questions
 * with their required flags; the page itself is the fallback for a board that does not serve the detail endpoint.
 */

/** BambooHR's application form. A page with two matching roots fails closed. */
export const BAMBOOHR_FORM_SELECTOR =
  "form#applicationForm, form#application-form, form#job-application-form, form[action*='apply'], form[data-testid='application-form']";

const SILENT_FIELDS = new Set([
  "captcha",
  "disabilityId",
  "ethnicityId",
  "genderId",
  "tabular",
  "veteranStatusId",
]);

const optionSchema = z.looseObject({
  id: z.union([z.string(), z.number()]).optional(),
  text: z.string(),
});

const fieldSchema = z.looseObject({
  isRequired: z.boolean().optional(),
  label: z.string(),
  options: z.array(optionSchema).optional(),
});

const customQuestionSchema = z.looseObject({
  id: z.union([z.string(), z.number()]),
  isRequired: z.boolean().optional(),
  options: z.array(z.string()).optional(),
  question: z.string(),
  type: z.string().optional(),
});

const detailSchema = z.looseObject({
  result: z.looseObject({
    formFields: z.record(z.string(), z.unknown()).optional(),
  }),
});

const ADDRESS_FIELDS = new Set([
  "city",
  "countryId",
  "state",
  "streetAddress",
  "zip",
]);

const FIELD_TYPES = new Map<string, QuestionFieldType>([
  ["coverLetterFileId", "file"],
  ["dateAvailable", "date"],
  ["email", "email"],
  ["linkedinUrl", "url"],
  ["phone", "phone"],
  ["phoneNumber", "phone"],
  ["resumeFileId", "file"],
  ["websiteUrl", "url"],
]);

const CUSTOM_FIELD_TYPES = new Map<string, QuestionFieldType>([
  ["checkbox", "checkbox"],
  ["date", "date"],
  ["dropdown", "select"],
  ["file", "file"],
  ["long", "textarea"],
  ["multiselect", "multiselect"],
  ["number", "number"],
  ["short", "text"],
  ["text", "text"],
  ["textarea", "textarea"],
  ["yes_no", "radio"],
]);

/** The field names BambooHR prints with the employer's own words, when the page's own labels are missing. */
export const BAMBOOHR_LABELS: ReadonlyMap<string, string> = new Map([
  ["firstName", "First name"],
  ["lastName", "Last name"],
  ["email", "Email"],
  ["phoneNumber", "Phone"],
  ["city", "City"],
  ["country", "Country"],
  ["linkedinUrl", "LinkedIn"],
  ["websiteUrl", "Website"],
  ["resume", "Resume"],
  ["coverLetter", "Cover letter"],
]);

const SKIPPED_NAMES: ReadonlySet<string> = new Set(["jobId", "source"]);

/**
 * The BambooHR careers detail endpoint that carries the job's application fields.
 *
 * @param url A BambooHR posting or detail URL.
 * @returns The detail JSON URL, or null when the URL is not a BambooHR posting.
 */
export function bamboohrDetailUrl(url: string) {
  let parsed: URL;

  try {
    parsed = new URL(url);
  } catch {
    return null;
  }

  const match = /^\/careers\/(?<id>[^/]+)(?:\/detail)?\/?$/u.exec(
    parsed.pathname,
  );

  if (match?.groups?.["id"] === undefined) {
    return null;
  }

  return `${parsed.origin}/careers/${match.groups["id"]}/detail`;
}

function optionLabels(options: readonly { text: string }[] | undefined) {
  return (options ?? [])
    .map((option) => option.text.trim())
    .filter((text) => text !== "");
}

function fieldTypeFor(name: string, label: string, options: readonly string[]) {
  const byName = FIELD_TYPES.get(name);

  if (byName !== undefined) {
    return byName;
  }

  if (name === "references") {
    return "textarea" satisfies QuestionFieldType;
  }

  if (options.length > 0) {
    return "select" satisfies QuestionFieldType;
  }

  return /reference/iu.test(label)
    ? ("textarea" satisfies QuestionFieldType)
    : ("text" satisfies QuestionFieldType);
}

function detailQuestion(name: string, field: z.output<typeof fieldSchema>) {
  const options = optionLabels(field.options);
  const fieldType = fieldTypeFor(name, field.label, options);

  return {
    fieldName: ADDRESS_FIELDS.has(name) ? `${name}.value` : name,
    fieldType,
    label: field.label.trim(),
    options: fieldType === "select" ? options : [],
    required: field.isRequired === true,
  } satisfies PortalQuestion;
}

function customQuestion(field: z.output<typeof customQuestionSchema>) {
  const rawType = field.type ?? "short";
  const fieldType = CUSTOM_FIELD_TYPES.get(rawType) ?? "text";

  let options: string[] = [];

  if (fieldType === "select") {
    options = (field.options ?? []).map((option) => option.trim());
  } else if (fieldType === "radio") {
    options = ["Yes", "No"];
  }

  return {
    fieldName: `customQuestionAnswers.${rawType}_${String(field.id)}`,
    fieldType,
    label: field.question.trim(),
    options,
    required: field.isRequired === true,
  } satisfies PortalQuestion;
}

/**
 * Reads a BambooHR posting's application fields from its careers detail JSON.
 *
 * @param body The `/careers/{id}/detail` response body.
 * @returns The form's questions, or null when the body is not a BambooHR detail response.
 */
export function parseBamboohrDetail(body: string): SignedPortalFormRead | null {
  const parsed = detailSchema.safeParse(parseJson(body));

  if (!parsed.success || parsed.data.result.formFields === undefined) {
    return null;
  }

  const questions: PortalQuestion[] = [];
  const unhandled: string[] = [];

  for (const [name, value] of Object.entries(parsed.data.result.formFields)) {
    if (SILENT_FIELDS.has(name)) {
      continue;
    }

    if (name === "customQuestions") {
      const custom = z.array(customQuestionSchema).safeParse(value);

      if (!custom.success) {
        unhandled.push(`${name}: custom questions`);

        continue;
      }

      for (const field of custom.data) {
        if (field.question.trim() !== "") {
          questions.push(customQuestion(field));
        }
      }

      continue;
    }

    const field = fieldSchema.safeParse(value);

    if (!field.success) {
      if (Array.isArray(value) && value.length > 0) {
        unhandled.push(`${name}: multiple values`);
      }

      continue;
    }

    if (field.data.label.trim() === "") {
      continue;
    }

    questions.push(detailQuestion(name, field.data));
  }

  return signedPortalFormRead({
    formLoaded: true,
    path: "bamboohr_html",
    questions,
    unhandled,
  });
}

function parseJson(body: string) {
  try {
    return parseJsonValue(body);
  } catch {
    return null;
  }
}

/**
 * Reads a BambooHR application page's form from its server-rendered HTML.
 *
 * @param html The apply page's first HTML response.
 * @returns The form's questions, its signature and the controls it cannot fill.
 */
export async function readBamboohrFormHtml(
  html: string,
): Promise<SignedPortalFormRead> {
  return signedPortalFormRead(
    await readPortalFormHtml(html, {
      labels: BAMBOOHR_LABELS,
      path: "bamboohr_html",
      skipNames: SKIPPED_NAMES,
    }),
  );
}

/**
 * Fetches a page over HTTP and hands its body to a parser.
 *
 * @param fetcher The HTTP function; tests pass a fixture-backed one.
 * @param url The page to read.
 * @param parse The parser for that page.
 * @returns The parse, or null when the request failed or the page is not that shape.
 */
async function readOrNull<T>(
  fetcher: FormFetcher,
  url: string,
  parse: (body: string) => T | null | Promise<T | null>,
) {
  let response: FormHttpResponse;

  try {
    response = await fetcher(url);
  } catch {
    return null;
  }

  return response.status >= 200 && response.status < 300 && response.body !== ""
    ? await parse(response.body)
    : null;
}

/**
 * Reads a BambooHR posting's form over HTTP, from the detail endpoint when it answers and the page otherwise.
 *
 * @param postingUrl The posting's careers URL.
 * @param fetcher The HTTP function; tests pass a fixture-backed one.
 * @returns The form, or null when the board answered with an error or without a form.
 */
export async function fetchBamboohrForm(
  postingUrl: string,
  fetcher: FormFetcher = fetchFormPage,
) {
  const detail = bamboohrDetailUrl(postingUrl);

  if (detail !== null) {
    const parsed = await readOrNull(fetcher, detail, parseBamboohrDetail);

    if (parsed !== null) {
      return parsed;
    }
  }

  return await readOrNull(
    fetcher,
    postingUrl,
    async (body) => await readBamboohrFormHtml(body),
  );
}
