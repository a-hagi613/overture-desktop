import { z } from "zod";

import type { QuestionFieldType } from "./forms/types.ts";

/** Any JSON value, so parse boundaries take parsed input rather than an unparsed `unknown`. */
export type JsonValue =
  string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

/**
 * The Greenhouse HTTP reader used before any browser opens (`docs/SPEC.md` §7.3, §10.2).
 *
 * Prep (P4) reads a board's job list and the posting's question list from `boards-api.greenhouse.io`, so a card
 * is built from the same fields the hosted form will show. Nothing here opens a browser or touches a profile;
 * the adapter's DOM filler and verifier read the live form afterwards.
 */

/** The public Greenhouse board API. EU boards use the same API and a `job-boards.eu.greenhouse.io` page. */
export const GREENHOUSE_API_ORIGIN = "https://boards-api.greenhouse.io";

const jobSchema = z.object({
  id: z.union([z.number(), z.string()]).transform(String),
  title: z.string(),
  absolute_url: z.string().nullish(),
  location: z.object({ name: z.string().nullish() }).nullish(),
  updated_at: z.string().nullish(),
  first_published: z.string().nullish(),
  language: z.string().nullish(),
  company_name: z.string().nullish(),
  internal_job_id: z.number().nullish(),
});

const boardResponseSchema = z.object({ jobs: z.array(jobSchema) });

const contentJobSchema = jobSchema.extend({
  content: z.string().nullish(),
  departments: z.array(z.object({ name: z.string().nullish() })).nullish(),
});

const questionValueSchema = z.object({
  label: z.string().nullish(),
});

const questionFieldSchema = z.object({
  name: z.string().nullish(),
  type: z.string().nullish(),
  values: z.array(questionValueSchema).nullish(),
});

const questionSchema = z.object({
  label: z.string().nullish(),
  required: z.boolean().nullish(),
  fields: z.array(questionFieldSchema).nullish(),
});

const questionsResponseSchema = z.object({
  id: z.union([z.number(), z.string()]).transform(String),
  questions: z.array(questionSchema).nullish(),
});

/** One posting on a board list. */
export interface GreenhouseJobSummary {
  id: string;
  title: string;
  absoluteUrl: string | null;
  location: string | null;
  updatedAt: string | null;
  firstPublished: string | null;
  companyName: string | null;
}

/** One posting with its description, from the single-job endpoint. */
export interface GreenhouseJobContent extends GreenhouseJobSummary {
  /** The posting body, still HTML as Greenhouse serves it. */
  content: string;
  departments: string[];
}

/** One answer option the hosted form offers. */
export interface GreenhouseQuestionValue {
  label: string;
}

/** One control behind a question. A resume question, for example, is an upload plus a text box. */
export interface GreenhouseQuestionField {
  name: string;
  /** Greenhouse's raw field type, kept for callers that need the board's own vocabulary. */
  rawType: string;
  fieldType: QuestionFieldType | null;
  values: GreenhouseQuestionValue[];
}

/** One question on the hosted form. */
export interface GreenhouseQuestion {
  label: string;
  required: boolean;
  fields: GreenhouseQuestionField[];
}

/** The questions a posting's hosted form will render. */
export interface GreenhouseQuestionSet {
  jobId: string;
  questions: GreenhouseQuestion[];
}

/** One control a plan can fill, flattened from the question set for Prep and the filler. */
export interface GreenhouseFormQuestion {
  fieldName: string;
  label: string;
  fieldType: QuestionFieldType;
  required: boolean;
  options: string[];
}

/** Reads a response as JSON without flattening a board error into a schema failure. */
export type GreenhouseFetcher = (
  url: string,
) => Promise<{ status: number; json: JsonValue | null }>;

const jsonValueSchema: z.ZodType<JsonValue, JsonValue> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(jsonValueSchema),
    z.record(z.string(), jsonValueSchema),
  ]),
);

/**
 * Parses an HTTP body as JSON before a caller sees it.
 *
 * @param body The raw response text.
 * @returns The parsed JSON value.
 */
export function parseJsonValue(body: string): JsonValue {
  return jsonValueSchema.parse(JSON.parse(body));
}

const defaultFetcher: GreenhouseFetcher = async (url) => {
  const response = await fetch(url, {
    headers: { accept: "application/json" },
  });

  if (!response.ok) {
    return { json: null, status: response.status };
  }

  return {
    json: parseJsonValue(await response.text()),
    status: response.status,
  };
};

/**
 * Parses a board job list.
 *
 * @param payload The JSON body `GET /v1/boards/{token}/jobs` returned.
 * @returns The postings, in the board's order.
 */
export function parseGreenhouseBoard(
  payload: JsonValue,
): GreenhouseJobSummary[] {
  return boardResponseSchema.parse(payload).jobs.map((job) => ({
    absoluteUrl: job.absolute_url ?? null,
    companyName: job.company_name ?? null,
    firstPublished: job.first_published ?? null,
    id: job.id,
    location: job.location?.name ?? null,
    title: job.title,
    updatedAt: job.updated_at ?? null,
  }));
}

/**
 * Parses one posting's description.
 *
 * @param payload The JSON body `GET /v1/boards/{token}/jobs/{id}` returned.
 * @returns The posting, with its HTML content and department names.
 */
export function parseGreenhouseJobContent(
  payload: JsonValue,
): GreenhouseJobContent {
  const job = contentJobSchema.parse(payload);

  return {
    absoluteUrl: job.absolute_url ?? null,
    companyName: job.company_name ?? null,
    content: job.content ?? "",
    departments: (job.departments ?? [])
      .map((department) => department.name ?? "")
      .filter(Boolean),
    firstPublished: job.first_published ?? null,
    id: job.id,
    location: job.location?.name ?? null,
    title: job.title,
    updatedAt: job.updated_at ?? null,
  };
}

/**
 * Maps a Greenhouse field type onto the field kind a plan can answer.
 *
 * @param rawType The `type` of a question field, for example `input_text`.
 * @returns The field type, or null for a control Overture cannot fill.
 */
export function greenhouseFieldTypeOf(
  rawType: string,
): QuestionFieldType | null {
  switch (rawType) {
    case "input_text": {
      return "text";
    }

    case "textarea": {
      return "textarea";
    }

    case "input_file": {
      return "file";
    }

    case "input_email": {
      return "email";
    }

    case "input_tel":
    case "input_phone": {
      return "phone";
    }

    case "input_url": {
      return "url";
    }

    case "input_number": {
      return "number";
    }

    case "input_date": {
      return "date";
    }

    case "multi_value_single_select": {
      return "select";
    }

    case "multi_value_multi_select": {
      return "multiselect";
    }

    case "input_radio": {
      return "radio";
    }

    case "input_checkbox": {
      return "checkbox";
    }

    default: {
      return null;
    }
  }
}

/**
 * Parses the hosted form's question metadata.
 *
 * @param payload The JSON body `GET /v1/boards/{token}/jobs/{id}?questions=true` returned.
 * @returns The question set with every field mapped to a fillable kind.
 */
export function parseGreenhouseQuestions(
  payload: JsonValue,
): GreenhouseQuestionSet {
  const parsed = questionsResponseSchema.parse(payload);

  return {
    jobId: parsed.id,
    questions: (parsed.questions ?? [])
      .map((question) => ({
        fields: (question.fields ?? [])
          .map((field) => ({
            fieldType: greenhouseFieldTypeOf(field.type ?? ""),
            name: field.name ?? "",
            rawType: field.type ?? "",
            values: (field.values ?? []).map((value) => ({
              label: value.label ?? "",
            })),
          }))
          .filter((field) => field.name !== ""),
        label: (question.label ?? "").trim(),
        required: question.required ?? false,
      }))
      .filter(
        (question) => question.label !== "" && question.fields.length > 0,
      ),
  };
}

/**
 * Flattens a question set into one entry per fillable control, which is what Prep and the filler consume.
 *
 * Fields Overture cannot fill (an unknown control type) are dropped rather than guessed at, and a label shared
 * by an upload and a text box stays shared, so the verifier can still pair them.
 *
 * @param set A parsed question set.
 * @returns The form questions, in board order.
 */
export function flattenGreenhouseQuestions(
  set: GreenhouseQuestionSet,
): GreenhouseFormQuestion[] {
  const flattened: GreenhouseFormQuestion[] = [];

  for (const question of set.questions) {
    for (const field of question.fields) {
      if (field.fieldType === null) {
        continue;
      }

      flattened.push({
        fieldName: field.name,
        fieldType: field.fieldType,
        label: question.label,
        options: field.values.map((value) => value.label),
        required: question.required,
      });
    }
  }

  return flattened;
}

/**
 * Fetches one posting's description, returning null when the posting is gone.
 *
 * @param boardToken The board token, for example `sampleco`.
 * @param jobId The Greenhouse posting id.
 * @param fetcher The HTTP reader; tests pass a fixture-backed one.
 * @param origin The API origin; defaults to `GREENHOUSE_API_ORIGIN`.
 * @returns The posting with its HTML content, or null for a 404.
 */
export async function fetchGreenhouseJobContent(
  boardToken: string,
  jobId: string,
  fetcher: GreenhouseFetcher = defaultFetcher,
  origin: string = GREENHOUSE_API_ORIGIN,
): Promise<GreenhouseJobContent | null> {
  const token = encodeURIComponent(boardToken);
  const id = encodeURIComponent(jobId);

  const response = await fetcher(`${origin}/v1/boards/${token}/jobs/${id}`);

  if (response.status === 404) {
    return null;
  }

  if (response.status !== 200) {
    throw new Error(
      `Greenhouse job request failed with ${String(response.status)}`,
    );
  }

  return parseGreenhouseJobContent(response.json);
}

/**
 * Fetches a posting's question metadata, returning null when the posting is gone.
 *
 * @param boardToken The board token, for example `sampleco`.
 * @param jobId The Greenhouse posting id.
 * @param fetcher The HTTP reader; tests pass a fixture-backed one.
 * @param origin The API origin; defaults to `GREENHOUSE_API_ORIGIN`.
 * @returns The parsed question set, or null for a 404.
 */
export async function fetchGreenhouseQuestions(
  boardToken: string,
  jobId: string,
  fetcher: GreenhouseFetcher = defaultFetcher,
  origin: string = GREENHOUSE_API_ORIGIN,
): Promise<GreenhouseQuestionSet | null> {
  const token = encodeURIComponent(boardToken);
  const id = encodeURIComponent(jobId);

  const response = await fetcher(
    `${origin}/v1/boards/${token}/jobs/${id}?questions=true`,
  );

  if (response.status === 404) {
    return null;
  }

  if (response.status !== 200) {
    throw new Error(
      `Greenhouse questions request failed with ${String(response.status)}`,
    );
  }

  return parseGreenhouseQuestions(response.json);
}
