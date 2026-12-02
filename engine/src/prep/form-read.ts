/**
 * Reading an application form without a browser (`docs/SPEC.md` §8 steps 1–2).
 *
 * Step 1 re-checks the posting is live: a 404, a 410 or a closed marker means the job is gone and the
 * application moves to `closed`. A network failure is *unknown*, never closed: a laptop that is briefly offline
 * must not throw away a job.
 *
 * Step 2 reads the form through the ATS's own HTTP reader. Greenhouse publishes every question of a posting as
 * JSON, so its reader is exact and needs no page rendering. A reader that cannot see the form says so, and the
 * caller moves to the browser read; an unreadable form is never treated as an empty one.
 */

import { z } from "zod";

import { formSignature } from "./plan-cache.ts";
import type { PlanCacheStore } from "./plan-cache.ts";
import { FORM_FIELD_TYPES, OPTION_FIELD_TYPES } from "./form.ts";
import type {
  FormField,
  FormFieldType,
  FormPlan,
  FormRead,
  FormReadInput,
  FormReader,
  PersonGate,
} from "./form.ts";
import type { HttpSend } from "./http.ts";

/** Whether a posting's page still takes applications. */
export type LivenessState = "live" | "closed" | "unknown";

/** The result of step 1, with the evidence that decided it. */
export interface LiveCheck {
  state: LivenessState;
  detail: string;
}

const GONE_MARKERS: readonly RegExp[] = [
  /\bno longer accepting applications\b/iu,
  /\b(?:this|the) (?:job|role|position|posting) (?:has been|is now|is) (?:filled|closed|expired)\b/iu,
  /\bapplications (?:are|is) (?:now )?closed\b/iu,
  /\bjob posting (?:has )?expired\b/iu,
  /\bthis posting is closed\b/iu,
];

const FORM_MARKERS: readonly RegExp[] = [
  /<form[\s>]/iu,
  /\bapplication_form\b/iu,
];

/**
 * Step 1: checks the posting still exists and still takes applications.
 *
 * @param input The HTTP function and the posting's apply URL.
 * @returns `live`, `closed` with the evidence, or `unknown` when the page could not be read.
 */
export async function checkPostingLive(input: {
  send: HttpSend;
  url: string;
}): Promise<LiveCheck> {
  let response: Response;

  try {
    response = await input.send(input.url, {
      method: "GET",
      redirect: "follow",
      headers: { accept: "text/html" },
    });
  } catch {
    return {
      state: "unknown",
      detail: "the posting page could not be reached",
    };
  }

  if (response.status === 404 || response.status === 410) {
    return {
      state: "closed",
      detail: `the posting page answered HTTP ${String(response.status)}`,
    };
  }

  if (!response.ok) {
    return {
      state: "unknown",
      detail: `the posting page answered HTTP ${String(response.status)}`,
    };
  }

  let html: string;

  try {
    html = await response.text();
  } catch {
    return { state: "unknown", detail: "the posting page could not be read" };
  }

  for (const marker of GONE_MARKERS) {
    if (marker.test(html)) {
      return { state: "closed", detail: "the posting page says it is closed" };
    }
  }

  for (const marker of FORM_MARKERS) {
    if (marker.test(html)) {
      return { state: "live", detail: "the page has an apply form" };
    }
  }

  return { state: "live", detail: "the posting page answered" };
}

const greenhousePayloadSchema = z.object({
  questions: z.array(
    z.object({
      label: z.string(),
      required: z.boolean().optional(),
      fields: z.array(
        z.object({
          name: z.string(),
          type: z.string(),
          values: z.array(z.object({ label: z.string() }).loose()).optional(),
        }),
      ),
    }),
  ),
});

type GreenhousePayload = z.output<typeof greenhousePayloadSchema>;

const FIELD_TYPE_BY_GREENHOUSE = new Map<string, FormFieldType>([
  ["checkbox", "checkbox"],
  ["date", "date"],
  ["input_email", "email"],
  ["input_file", "file"],
  ["input_number", "number"],
  ["input_phone", "phone"],
  ["input_text", "text"],
  ["input_url", "url"],
  ["multi_value_multi_select", "multiselect"],
  ["multi_value_single_select", "select"],
  ["radio", "radio"],
  ["textarea", "textarea"],
]);

function fieldTypeFor(raw: string): FormFieldType {
  const known = FIELD_TYPE_BY_GREENHOUSE.get(raw);

  if (known !== undefined) {
    return known;
  }

  return FORM_FIELD_TYPES.find((candidate) => candidate === raw) ?? "text";
}

/**
 * Step 2 for Greenhouse: turns the questions API payload into answerable fields.
 *
 * A question with no visible control (a heading, for instance) is skipped. A repeated control name gets a
 * position prefix so every field id stays unique within the form.
 *
 * @param raw The parsed JSON payload from the questions API.
 * @param postingIdPart The posting's id, used only to keep ids stable across readings.
 * @returns The fields, in page order.
 */
export function parseGreenhouseQuestions(
  raw: z.input<typeof greenhousePayloadSchema>,
  postingIdPart: string,
): FormField[] {
  const payload: GreenhousePayload = greenhousePayloadSchema.parse(raw);
  const fields: FormField[] = [];
  const usedNames = new Set<string>();

  for (const [questionIndex, question] of payload.questions.entries()) {
    const label = question.label.trim();

    if (label === "" || question.fields.length === 0) {
      continue;
    }

    for (const control of question.fields) {
      const name = control.name.trim();

      if (name === "") {
        continue;
      }

      const repeated = usedNames.has(name);

      const fieldName = repeated
        ? `${postingIdPart}-${String(questionIndex)}-${name}`
        : name;

      usedNames.add(name);

      const options: string[] = [];

      for (const value of control.values ?? []) {
        const option = value.label.trim();

        if (option !== "") {
          options.push(option);
        }
      }

      const fieldType = fieldTypeFor(control.type);

      fields.push({
        fieldId: fieldName,
        fieldName: name,
        label,
        fieldType,
        required: question.required === true,
        options: OPTION_FIELD_TYPES.some((candidate) => candidate === fieldType)
          ? options
          : [],
        position: fields.length,
      });
    }
  }

  return fields;
}

const GREENHOUSE_QUESTIONS_URL = "https://boards-api.greenhouse.io/v1/boards";

/**
 * The Greenhouse HTTP reader: the questions API keyed by tenant and posting id.
 * @param deps The HTTP function.
 * @returns A reader for greenhouse forms.
 */
export function createGreenhouseQuestionsReader(deps: {
  send: HttpSend;
}): FormReader {
  return {
    read: async (input) => {
      const url = `${GREENHOUSE_QUESTIONS_URL}/${encodeURIComponent(input.tenant)}/jobs/${encodeURIComponent(input.postingId)}?questions=true`;

      let response: Response;

      try {
        response = await deps.send(url, {
          method: "GET",
          headers: { accept: "application/json" },
        });
      } catch {
        return {
          kind: "unavailable",
          detail: "the Greenhouse questions API could not be reached",
        };
      }

      if (!response.ok) {
        return {
          kind: "unavailable",
          detail: `the Greenhouse questions API answered HTTP ${String(response.status)}`,
        };
      }

      let body: z.input<typeof greenhousePayloadSchema>;

      try {
        body = greenhousePayloadSchema.parse(await response.json());
      } catch {
        return {
          kind: "unavailable",
          detail: "the Greenhouse questions API returned no questions",
        };
      }

      return {
        kind: "questions",
        plan: {
          readPath: "greenhouse_questions_api",
          fields: parseGreenhouseQuestions(body, input.postingId),
        },
      };
    },
  };
}

function sameFields(
  left: readonly FormField[],
  right: readonly FormField[],
): boolean {
  if (left.length !== right.length) {
    return false;
  }

  return left.every((field, index) => {
    const other = right[index];

    return (
      other !== undefined &&
      field.fieldId === other.fieldId &&
      field.fieldName === other.fieldName &&
      field.label === other.label &&
      field.fieldType === other.fieldType &&
      field.required === other.required &&
      field.options.length === other.options.length &&
      field.options.every(
        (option, optionIndex) => option === other.options[optionIndex],
      )
    );
  });
}

/** A form read together with its cache signature. */
export type CachedFormRead =
  | {
      kind: "questions";
      plan: FormPlan;
      signature: string;
      cached: boolean;
    }
  | { kind: "sign_in_required"; detail: string }
  | { kind: "person_required"; gate: PersonGate; detail: string }
  | { kind: "unavailable"; detail: string };

/**
 * Reads a form and consults the plan cache by its signature.
 *
 * The live form always decides: a cached plan is only returned when its signature matches the fields just read,
 * so a changed form can never be answered from a stale plan. A match still saves the parse and keeps any later
 * decisions recorded against the signature.
 *
 * @param reader The ATS reader.
 * @param store The plan cache.
 * @param input The posting's coordinates: its family, board identity and URL.
 * @returns The plan, its signature, and whether it came from the cache.
 */
export async function readFormWithCache(
  reader: FormReader,
  store: PlanCacheStore,
  input: FormReadInput,
): Promise<CachedFormRead> {
  const read: FormRead = await reader.read(input);

  if (read.kind !== "questions") {
    return read;
  }

  const signature = await formSignature(read.plan.fields);
  const cached = store.get(signature);

  if (cached !== null && sameFields(cached.fields, read.plan.fields)) {
    return { kind: "questions", plan: cached, signature, cached: true };
  }

  store.put(signature, read.plan);

  return { kind: "questions", plan: read.plan, signature, cached: false };
}
