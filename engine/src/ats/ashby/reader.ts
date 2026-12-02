import { z } from "zod";

import type { Page } from "playwright-core";

import type { QuestionFieldType } from "../greenhouse/forms/types.ts";
import type { FormFetcher, ReadFormQuestion } from "../portal/questions.ts";

import {
  fetchFormPage,
  formSignatureForQuestions,
} from "../portal/questions.ts";

/**
 * Ashby's form reader (`docs/SPEC.md` §7.3, §8 step 2).
 *
 * Ported from Overture `0f52307d:src/server/pipeline/form-read.ts` (`readAshbyGraphqlResponse`) and
 * `src/server/dispatch/ats/ashby.ts` (`readAshbyQuestions`). Ashby renders its form in React, so prep reads the
 * posting's form definition from Ashby's public GraphQL API; the browser reader is the fallback for a page the
 * API could not describe.
 */

export const ASHBY_DEFAULT_JOBS_BASE_URL = "https://jobs.ashbyhq.com";

/** The endpoint Ashby's hosted job pages call to submit an application. */
export const ASHBY_SUBMIT_PATH = "/api/non-user-graphql";

const ASHBY_FIELD_TYPES = new Map<string, QuestionFieldType>([
  ["String", "text"],
  ["LongText", "textarea"],
  ["RichText", "textarea"],
  ["Email", "email"],
  ["Phone", "phone"],
  ["Url", "url"],
  ["Date", "date"],
  ["Number", "number"],
  ["Currency", "number"],
  ["Boolean", "radio"],
  ["ValueSelect", "radio"],
  ["MultiValueSelect", "multiselect"],
  ["DimensionSelect", "select"],
  ["Location", "text"],
  ["SocialLink", "url"],
  ["Score", "text"],
  ["LinearRating", "number"],
  ["NPSRating", "number"],
  ["EducationHistory", "text"],
  ["File", "file"],
]);

/** The rendered DOM uses HTML input types, not Ashby's GraphQL vocabulary. */
const ASHBY_DOM_FIELD_TYPES: readonly [string, QuestionFieldType][] = [
  ["email", "email"],
  ["tel", "phone"],
  ["url", "url"],
  ["number", "number"],
  ["date", "date"],
];

export const ASHBY_GRAPHQL_QUERY = `query ApiJobPosting($organizationHostedJobsPageName: String!, $jobPostingId: String!) {
  jobPosting(organizationHostedJobsPageName: $organizationHostedJobsPageName, jobPostingId: $jobPostingId) {
    id
    title
    applicationForm {
      sections {
        fieldEntries {
          field
          isRequired
          isHidden
        }
      }
    }
    surveyForms {
      sections {
        fieldEntries {
          field
          isRequired
          isHidden
        }
      }
    }
  }
}`;

const ashbySelectableValueSchema = z.union([
  z
    .object({ label: z.string(), value: z.string().nullish() })
    .loose()
    .transform((value) => value.label),
  z.string(),
]);

const ashbyFieldSchema = z
  .object({
    path: z.string().nullish(),
    title: z.string().nullish(),
    type: z.string().nullish(),
    selectableValues: z.array(ashbySelectableValueSchema).nullish(),
  })
  .loose();

const ashbyFieldEntrySchema = z
  .object({
    field: ashbyFieldSchema,
    isRequired: z.boolean().nullish(),
    isHidden: z.boolean().nullish(),
  })
  .loose();

const ashbySectionSchema = z
  .object({
    fieldEntries: z.array(ashbyFieldEntrySchema).nullish(),
  })
  .loose();

const ashbyFormSchema = z
  .object({
    sections: z.array(ashbySectionSchema).nullish(),
  })
  .loose();

const ashbyResponseSchema = z
  .object({
    data: z
      .object({
        jobPosting: z
          .object({
            applicationForm: ashbyFormSchema.nullish(),
            surveyForms: z.array(ashbyFormSchema).nullish(),
          })
          .loose()
          .nullish(),
      })
      .loose()
      .nullish(),
    errors: z
      .array(z.object({ message: z.string().nullish() }).loose())
      .nullish(),
  })
  .loose();

const CLEAN_SPACE = /\s+/gu;

function cleanText(value: string) {
  return value.replaceAll(/[✱*]/gu, "").replaceAll(CLEAN_SPACE, " ").trim();
}

/**
 * Parses Ashby's GraphQL form definition.
 *
 * @param body The JSON body `ApiJobPosting` returned.
 * @returns The questions, the form signature and the read path, or null when Ashby sent no form.
 */
export function readAshbyGraphqlResponse(body: string) {
  let json: unknown;

  try {
    json = JSON.parse(body);
  } catch {
    return null;
  }

  const parsed = ashbyResponseSchema.safeParse(json);

  if (!parsed.success || (parsed.data.errors?.length ?? 0) > 0) {
    return null;
  }

  const posting = parsed.data.data?.jobPosting;

  if (posting === null || posting === undefined) {
    return null;
  }

  const forms = [posting.applicationForm, ...(posting.surveyForms ?? [])];
  const questions: ReadFormQuestion[] = [];

  for (const form of forms) {
    for (const section of form?.sections ?? []) {
      for (const entry of section.fieldEntries ?? []) {
        if (entry.isHidden === true) {
          continue;
        }

        const { field } = entry;
        const type = field.type ?? "";
        const label = cleanText(field.title ?? "");
        const fieldName = field.path ?? "";

        if (
          label === "" ||
          fieldName === "" ||
          ASHBY_FIELD_TYPES.get(type) === undefined
        ) {
          continue;
        }

        const options = (field.selectableValues ?? [])
          .map((value) => cleanText(value))
          .filter((option) => option !== "");

        questions.push({
          fieldName,
          fieldType: ASHBY_FIELD_TYPES.get(type) ?? "text",
          label,
          options:
            type === "Boolean" && options.length === 0
              ? ["Yes", "No"]
              : options,
          required: entry.isRequired === true,
        });
      }
    }
  }

  if (questions.length === 0) {
    return null;
  }

  return {
    formLoaded: true,
    formSignature: formSignatureForQuestions("ashby_graphql", questions),
    path: "ashby_graphql" as const,
    questions,
  };
}

/**
 * Builds the GraphQL URL for one Ashby host.
 *
 * @param baseUrl The jobs host; defaults to `jobs.ashbyhq.com`.
 * @returns The endpoint, or null for an unreadable base URL.
 */
export function ashbyGraphqlUrl(baseUrl: string = ASHBY_DEFAULT_JOBS_BASE_URL) {
  try {
    const url = new URL(baseUrl);
    url.pathname = ASHBY_SUBMIT_PATH;
    url.search = "?op=ApiJobPosting";

    return url.toString();
  } catch {
    return null;
  }
}

/**
 * The apply URL for one Ashby posting: the job page gains `/application`, where the form lives.
 *
 * @param url A posting or apply URL.
 * @returns The apply URL, or null when the URL is not an Ashby posting.
 */
export function ashbyApplyUrl(url: string) {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname.replace(/\/+$/u, "");

    if (path.endsWith("/application")) {
      return `${parsed.origin}${path}${parsed.search}`;
    }

    if (!/^\/[^/]+\/[^/]+$/u.test(path)) {
      return null;
    }

    return `${parsed.origin}${path}/application${parsed.search}`;
  } catch {
    return null;
  }
}

/**
 * Reads an Ashby posting's form over GraphQL.
 *
 * @param input The organization slug and posting id.
 * @param fetcher The HTTP function; tests pass a fixture-backed one.
 * @returns The parsed form, or null when the API could not be read.
 */
export async function fetchAshbyForm(
  input: { tenant: string; atsJobId: string; origin?: string | undefined },
  fetcher: FormFetcher = fetchFormPage,
): Promise<Awaited<ReturnType<typeof readAshbyGraphqlResponse>>> {
  const url = ashbyGraphqlUrl(input.origin);

  if (url === null) {
    return null;
  }

  const response = await fetcher(url, {
    body: JSON.stringify({
      operationName: "ApiJobPosting",
      query: ASHBY_GRAPHQL_QUERY,
      variables: {
        jobPostingId: input.atsJobId,
        organizationHostedJobsPageName: input.tenant,
      },
    }),
    headers: { "content-type": "application/json" },
    method: "POST",
  });

  if (response.status !== 200) {
    return null;
  }

  return readAshbyGraphqlResponse(response.body);
}

/**
 * The browser fallback: reads Ashby's rendered form controls.
 *
 * @param page The apply page the browser opened.
 * @returns The questions, with their labels, kinds, options and required flags.
 */
export async function readAshbyQuestions(
  page: Page,
): Promise<ReadFormQuestion[]> {
  return page.evaluate(
    (input: {
      fieldTypes: [string, QuestionFieldType][];
      selector: string;
      yesNo: { group: string; option: string };
    }) => {
      const fieldTypes = new Map(input.fieldTypes);
      const questions: ReadFormQuestion[] = [];
      const roots = [...document.querySelectorAll(input.selector)];

      if (roots.length !== 1) {
        return questions;
      }

      const [root] = roots;

      if (root === undefined) {
        return questions;
      }

      for (const entry of root.querySelectorAll(
        "[class*='ashby-application-form-field-entry'], fieldset[class*='ashby-application-form-input-radio-group'], fieldset[class*='ashby-application-form-input-checkbox-group']",
      )) {
        const labelElement =
          entry.querySelector(":scope > label") ??
          entry.querySelector("label.ashby-application-form-question-title");

        const label = (labelElement?.textContent ?? "")
          .replaceAll(/\s+/gu, " ")
          .trim();

        if (label === "") {
          continue;
        }

        const fileInput =
          entry.querySelector<HTMLInputElement>("input[type='file']");

        if (fileInput !== null) {
          questions.push({
            fieldName: fileInput.name === "" ? fileInput.id : fileInput.name,
            fieldType: "file",
            label,
            options: [],
            required: fileInput.required,
          });

          continue;
        }

        const required =
          labelElement instanceof HTMLElement &&
          /(?:^|\s)_required_/u.test(labelElement.className)
            ? true
            : entry.querySelector("[required], [aria-required='true']") !==
              null;

        const radios = [
          ...entry.querySelectorAll<HTMLInputElement>("input[type='radio']"),
        ];

        const boxes = [
          ...entry.querySelectorAll<HTMLInputElement>("input[type='checkbox']"),
        ];

        const yesNoOptions = [
          ...entry.querySelectorAll<HTMLButtonElement>(
            `${input.yesNo.group} ${input.yesNo.option}`,
          ),
        ];

        if (yesNoOptions.length > 0) {
          const box = entry.querySelector<HTMLInputElement>(
            `${input.yesNo.group} input[type='checkbox']`,
          );

          questions.push({
            fieldName: box?.name ?? "",
            fieldType: "radio",
            label,
            options: yesNoOptions.map((button) =>
              button.textContent.replaceAll(/\s+/gu, " ").trim(),
            ),
            required,
          });

          continue;
        }

        if (radios.length > 0) {
          const [first] = radios;

          questions.push({
            fieldName: first?.name ?? "",
            fieldType: "radio",
            label,
            options: radios.map((control) => {
              const text =
                control.id === ""
                  ? ""
                  : (document.querySelector(
                      `label[for="${CSS.escape(control.id)}"]`,
                    )?.textContent ?? "");

              return text.replaceAll(/\s+/gu, " ").trim() || control.value;
            }),
            required,
          });

          continue;
        }

        if (boxes.length > 0) {
          const [first] = boxes;

          questions.push({
            fieldName: first?.name ?? "",
            fieldType: "multiselect",
            label,
            options: boxes.map((control) => {
              const text =
                control.id === ""
                  ? ""
                  : (document.querySelector(
                      `label[for="${CSS.escape(control.id)}"]`,
                    )?.textContent ?? "");

              return text.replaceAll(/\s+/gu, " ").trim() || control.value;
            }),
            required,
          });

          continue;
        }

        const select = entry.querySelector<HTMLSelectElement>("select");
        const textarea = entry.querySelector<HTMLTextAreaElement>("textarea");

        const text = entry.querySelector<HTMLInputElement>(
          "input:not([type='file']):not([type='radio']):not([type='checkbox']):not([type='hidden'])",
        );

        if (select !== null) {
          questions.push({
            fieldName: select.name === "" ? select.id : select.name,
            fieldType: "select",
            label,
            options: [...select.options].flatMap((option) =>
              option.value === ""
                ? []
                : [option.textContent.replaceAll(/\s+/gu, " ").trim()],
            ),
            required,
          });

          continue;
        }

        if (textarea !== null) {
          questions.push({
            fieldName: textarea.name === "" ? textarea.id : textarea.name,
            fieldType: "textarea",
            label,
            options: [],
            required,
          });

          continue;
        }

        if (text !== null) {
          let fieldName = text.name;

          if (fieldName === "") {
            fieldName = text.id;
          }

          if (fieldName === "") {
            fieldName = labelElement?.getAttribute("for") ?? "";
          }

          if (fieldName === "") {
            continue;
          }

          questions.push({
            fieldName,
            fieldType: fieldTypes.get(text.type) ?? "text",
            label,
            options: [],
            required,
          });
        }
      }

      return questions;
    },
    {
      fieldTypes: [...ASHBY_DOM_FIELD_TYPES],
      selector: ".ashby-job-posting-right-pane",
      yesNo: {
        group: "[class*='ashby-application-form-input-yesno']",
        option: "button.ashby-application-form-input-yesno-option",
      },
    },
  );
}
