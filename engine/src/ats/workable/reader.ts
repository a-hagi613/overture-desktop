import { z } from "zod";

import type { Page } from "playwright-core";

import type { QuestionFieldType } from "../greenhouse/forms/types.ts";
import type { FormFetcher, ReadFormQuestion } from "../portal/questions.ts";

import { readPortalFormQuestions } from "../portal/dom-form.ts";
import {
  fetchFormPage,
  formSignatureForQuestions,
} from "../portal/questions.ts";

/**
 * Workable's form reader (`docs/SPEC.md` §7.3, §8 step 2).
 *
 * Ported from Overture `0f52307d:src/server/pipeline/form-read.ts` (`readWorkableFormResponse`) and
 * `src/server/dispatch/ats/workable.ts` (`readWorkableQuestions`). Workable publishes a posting's form as JSON
 * at its apply API, so prep reads it over plain HTTP; the browser reader is the fallback.
 */

export const WORKABLE_APPLY_ORIGIN = "https://apply.workable.com";

const WORKABLE_STRUCTURAL_TYPES = new Set(["group", "hidden", "info"]);

const WORKABLE_FIELD_TYPES = new Map<string, QuestionFieldType>([
  ["text", "text"],
  ["string", "text"],
  ["email", "email"],
  ["phone", "phone"],
  ["paragraph", "textarea"],
  ["free_text", "textarea"],
  ["date", "date"],
  ["number", "number"],
  ["numeric", "number"],
  ["boolean", "radio"],
  ["dropdown", "select"],
  ["multiple", "multiselect"],
  ["multiple_choice", "multiselect"],
  ["file", "file"],
]);

const CLEAN_SPACE = /\s+/gu;

function cleanText(value: string) {
  return value.replaceAll(/[✱*]/gu, "").replaceAll(CLEAN_SPACE, " ").trim();
}

const workableOptionSchema = z
  .object({ name: z.string(), value: z.string() })
  .loose()
  .transform((option) => cleanText(option.value));

const workableFieldSchema = z
  .object({
    id: z.string().nullish(),
    label: z.string().nullish(),
    type: z.string().nullish(),
    required: z.boolean().nullish(),
    options: z.array(workableOptionSchema).nullish(),
  })
  .loose();

const workableSectionSchema = z
  .object({
    name: z.string().nullish(),
    fields: z.array(workableFieldSchema).nullish(),
  })
  .loose();

const workableFormSchema = z.union([
  z.array(workableSectionSchema),
  z.object({ sections: z.array(workableSectionSchema).nullish() }).loose(),
]);

/**
 * Parses Workable's form JSON.
 *
 * @param body The body of `GET /api/v1/jobs/{id}/form`.
 * @returns The questions, the form signature and the read path, or null when the body is not a Workable form.
 */
export function readWorkableFormResponse(body: string) {
  let json: unknown;

  try {
    json = JSON.parse(body);
  } catch {
    return null;
  }

  const parsed = workableFormSchema.safeParse(json);

  if (!parsed.success) {
    return null;
  }

  const sections = Array.isArray(parsed.data)
    ? parsed.data
    : (parsed.data.sections ?? []);

  const questions: ReadFormQuestion[] = [];

  for (const section of sections) {
    for (const field of section.fields ?? []) {
      const fieldName = (field.id ?? "").trim();
      const label = cleanText(field.label ?? "");
      const rawType = (field.type ?? "").trim().toLowerCase();
      const fieldType = WORKABLE_FIELD_TYPES.get(rawType);

      if (
        fieldName === "" ||
        label === "" ||
        WORKABLE_STRUCTURAL_TYPES.has(rawType) ||
        fieldType === undefined
      ) {
        continue;
      }

      const options = (field.options ?? []).filter((option) => option !== "");

      questions.push({
        fieldName,
        fieldType,
        label,
        options:
          fieldType === "radio" && options.length === 0
            ? ["Yes", "No"]
            : options,
        required: field.required === true,
      });
    }
  }

  if (questions.length === 0) {
    return null;
  }

  return {
    formLoaded: true,
    formSignature: formSignatureForQuestions("workable_form", questions),
    path: "workable_form" as const,
    questions,
  };
}

/**
 * Reads a Workable posting's form over HTTP.
 *
 * @param input The posting id and an optional origin override for tests.
 * @param fetcher The HTTP function; tests pass a fixture-backed one.
 * @returns The parsed form, or null when the API could not be read.
 */
export async function fetchWorkableForm(
  input: { atsJobId: string; origin?: string | undefined },
  fetcher: FormFetcher = fetchFormPage,
): Promise<Awaited<ReturnType<typeof readWorkableFormResponse>>> {
  const origin = input.origin ?? WORKABLE_APPLY_ORIGIN;
  const url = `${origin}/api/v1/jobs/${encodeURIComponent(input.atsJobId)}/form`;

  const response = await fetcher(url, {
    headers: { accept: "application/json" },
  });

  if (response.status !== 200) {
    return null;
  }

  return readWorkableFormResponse(response.body);
}

/**
 * The browser fallback: reads Workable's rendered form controls.
 *
 * @param page The apply page the browser opened.
 * @returns The questions, with their labels, kinds, options and required flags.
 */
export async function readWorkableQuestions(page: Page) {
  return await readPortalFormQuestions(page, WORKABLE_FORM_SELECTOR);
}

/** Workable marks its one application form with `data-ui`; the legacy class and id cover older boards. */
export const WORKABLE_FORM_SELECTOR =
  "form[data-ui='application-form'], form.application-form, form#application-form";
