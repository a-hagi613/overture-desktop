/**
 * Manatal's HTTP reader (`docs/SPEC.md` §8 step 2).
 *
 * Ported from Overture `0f52307d:src/server/pipeline/ats-json-forms.ts` and
 * `src/server/dispatch/ats/manatal.ts`. A Manatal career site serves an app shell at `/…/job/{id}/apply` and
 * builds the form from `GET /api/v1.0/jobs/{numeric id}/application-form/`, so prep reads that endpoint and
 * never needs the rendered page. The browser read only happens when the endpoint cannot answer.
 */

import { z } from "zod";

import type { FormRead } from "../../prep/form.ts";
import type { HttpSend } from "../../prep/http.ts";

import { parseJsonValue } from "../greenhouse/reader.ts";
import type { JsonValue } from "../greenhouse/reader.ts";

import type { PortalQuestion } from "../portal/html-form.ts";
import { portalQuestionsRead } from "../portal/reader.ts";

/**
 * The one application form Manatal mounts: the id is the stable anchor, the data-testid form covers the newer
 * career-site layout, and a `careers-page.com` page mounts its only form inside `#app` without an id.
 */
export const MANATAL_FORM_SELECTOR =
  "form#application-form, form[data-testid='application-form'], #app form";

/** The form API the apply page's numeric job id addresses. */
export const MANATAL_FORM_API = "https://www.careers-page.com/api/v1.0/jobs";

/**
 * Turns a Manatal posting URL into its apply URL.
 *
 * @param url A posting or apply URL.
 * @returns The apply URL, or null when the URL is not a Manatal posting.
 */
export function manatalApplyUrl(url: string) {
  let parsed: URL;

  try {
    parsed = new URL(url);
  } catch {
    return null;
  }

  const path = parsed.pathname.replace(/\/+$/u, "");

  if (path.endsWith("/apply")) {
    return `${parsed.origin}${path}${parsed.search}`;
  }

  if (!/\/(?:job|jobs)\/[^/]+$/u.test(path)) {
    return null;
  }

  return `${parsed.origin}${path}/apply${parsed.search}`;
}

/**
 * The numeric job id Manatal's apply page hands to its form API.
 *
 * @param pageHtml The `/apply` page HTML.
 * @returns The job id, or null when the page is not a Manatal apply page.
 */
export function manatalJobIdFromPage(pageHtml: string) {
  return (
    /selectedJobId\s*=\s*["']?(?<id>\d+)["']?/u.exec(pageHtml)?.groups?.[
      "id"
    ] ?? null
  );
}

/**
 * The form endpoint for one Manatal job.
 *
 * @param jobId The numeric id the apply page carries.
 * @returns The absolute form API URL.
 */
export function manatalFormApiUrl(jobId: string) {
  return `${MANATAL_FORM_API}/${encodeURIComponent(jobId)}/application-form/`;
}

const manatalFieldSchema = z.looseObject({
  client_field_answer_choices: z.array(z.string()).optional(),
  client_field_field_type: z.string().optional(),
  client_field_slug: z.string().optional(),
  field_type: z.string().optional(),
  id: z.union([z.string(), z.number()]),
  is_required: z.boolean().optional(),
  label: z.string(),
  response_type: z.string().optional(),
});

/** The fields Manatal draws as a select, and the choices it prints when a form omits them. */
const MANATAL_SELECT_SLUGS = new Map<string, readonly string[]>([
  ["current_notice_period", []],
  ["gender", ["Male", "Female", "Other"]],
  ["years_of_experience", []],
]);

const MANATAL_FILE_TYPES = new Set(["attachment", "resume"]);

/** Structured fields the form renders as a repeatable sub-form, which this read cannot answer. */
const MANATAL_COMPLEX_TYPES = new Set(["educations", "experiences"]);

const MANATAL_MULTISELECT_SLUGS = new Set([
  "industries",
  "languages",
  "nationalities",
]);

type ManatalField = z.output<typeof manatalFieldSchema>;

function manatalFieldType(field: ManatalField) {
  if (MANATAL_FILE_TYPES.has(field.field_type ?? "")) {
    return "file" as const;
  }

  if (MANATAL_MULTISELECT_SLUGS.has(field.client_field_slug ?? "")) {
    return "multiselect" as const;
  }

  if (MANATAL_SELECT_SLUGS.has(field.client_field_slug ?? "")) {
    return "select" as const;
  }

  if (
    field.client_field_field_type === "checkbox" ||
    field.client_field_field_type === "multiple_select_dropdown"
  ) {
    return "multiselect" as const;
  }

  if (field.client_field_field_type === "multiple_choice") {
    return "radio" as const;
  }

  if (field.client_field_field_type === "dropdown") {
    return "select" as const;
  }

  switch (field.response_type) {
    case "boolean": {
      return "checkbox" as const;
    }

    case "datetime": {
      return "date" as const;
    }

    case "integer": {
      return "number" as const;
    }

    case "longtext": {
      return "textarea" as const;
    }

    default: {
      break;
    }
  }

  switch (field.client_field_slug) {
    case "email": {
      return "email" as const;
    }

    case "phone_number": {
      return "phone" as const;
    }

    default: {
      return "text" as const;
    }
  }
}

function manatalOptions(field: ManatalField) {
  const chosen = MANATAL_SELECT_SLUGS.get(field.client_field_slug ?? "");

  if (chosen !== undefined && chosen.length > 0) {
    return [...chosen];
  }

  return (field.client_field_answer_choices ?? [])
    .map((option) => option.trim())
    .filter((option) => option !== "");
}

/**
 * Reads Manatal's application-form API response into a planner outcome.
 *
 * @param rawJson The `jobs/{id}/application-form/` response body.
 * @returns The plan, or `unavailable` when the body is not a Manatal form.
 */
export function readManatalFormJson(rawJson: JsonValue): FormRead {
  const parsed = z.array(manatalFieldSchema).safeParse(rawJson);

  if (!parsed.success) {
    return {
      kind: "unavailable",
      detail: "the Manatal form API returned no form",
    };
  }

  const questions: PortalQuestion[] = [];

  for (const field of parsed.data) {
    const label = field.label.trim();

    if (label === "" || MANATAL_COMPLEX_TYPES.has(field.field_type ?? "")) {
      continue;
    }

    const fieldType = manatalFieldType(field);

    questions.push({
      fieldName: String(field.id),
      fieldType,
      label,
      options: fieldType === "select" ? manatalOptions(field) : [],
      required: field.is_required === true,
    });
  }

  return portalQuestionsRead(questions);
}

/**
 * Fetches and reads one Manatal job's form over HTTP.
 *
 * @param send The HTTP function.
 * @param jobId The numeric id the apply page carries.
 * @returns The plan, or the reason the form could not be read.
 */
export async function fetchManatalForm(
  send: HttpSend,
  jobId: string,
): Promise<FormRead> {
  let response: Response;

  try {
    response = await send(manatalFormApiUrl(jobId), {
      headers: { accept: "application/json" },
      method: "GET",
    });
  } catch {
    return {
      kind: "unavailable",
      detail: "the Manatal form API could not be reached",
    };
  }

  if (!response.ok) {
    return {
      kind: "unavailable",
      detail: `the Manatal form API answered HTTP ${String(response.status)}`,
    };
  }

  try {
    return readManatalFormJson(parseJsonValue(await response.text()));
  } catch {
    return {
      kind: "unavailable",
      detail: "the Manatal form API returned no JSON",
    };
  }
}
