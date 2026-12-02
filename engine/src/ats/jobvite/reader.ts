import { z } from "zod";

import type {
  PortalQuestion,
  SignedPortalFormRead,
} from "../portal/html-form.ts";
import type { FormFetcher } from "../portal/questions.ts";

import { parseJsonValue } from "../greenhouse/reader.ts";
import { signedPortalFormRead } from "../portal/html-form.ts";
import { fetchFormPage, readFormOverHttp } from "../portal/questions.ts";

/**
 * The Jobvite HTTP reader (`docs/SPEC.md` §7.3, §8 step 2).
 *
 * Ported from Overture `0f52307d:src/server/pipeline/wave2-forms.ts` and
 * `src/server/dispatch/ats/jobvite.ts`. Jobvite's apply page is an Angular app that ships its whole form — the
 * personal-information fields and the employer's pre-screening questions — as `preloadedData` in the page, so the
 * form is readable over HTTP without rendering it.
 */

/** The one Angular form that owns the whole Jobvite application; a second copy fails closed. */
export const JOBVITE_FORM_SELECTOR = "form[name='scopeData.applyForm']";

/** The consent form the apply page shows before the application form. */
export const JOBVITE_CONSENT_SELECTOR = "form[name='consentForm']";

/** The resume control Jobvite portals outside the application form. */
export const JOBVITE_RESUME_SELECTOR = "input[type='file'][id='file-input-0']";

/**
 * The step button Jobvite shows while more form steps remain. This adapter fills and verifies the step that is
 * visible; paging through a further pre-screening step belongs to the executor (P9), which owns the flow.
 */
export const JOBVITE_NEXT_SELECTOR = "button[ng-click='nextStep()']";

const optionSchema = z.object({ key: z.string(), value: z.string() });

const fieldSchema = z.looseObject({
  fieldType: z.string(),
  multiSelect: z.boolean().optional(),
  name: z.string(),
  required: z.boolean().optional(),
  values: z.array(optionSchema).optional(),
  viewFieldEId: z.union([z.string(), z.number()]).optional(),
  fieldId: z.union([z.string(), z.number()]).optional(),
});

const prescreenFieldSchema = z.looseObject({
  fieldId: z.string(),
  fieldType: z.string(),
  multiSelect: z.boolean().optional(),
  name: z.string(),
  required: z.boolean().optional(),
  values: z.array(optionSchema).optional(),
});

const prescreenSchema = z.object({
  section: z.array(
    z.object({
      element: z.array(
        z.object({
          fields: z.array(prescreenFieldSchema),
          required: z.boolean().optional(),
        }),
      ),
    }),
  ),
});

const FIELD_TYPES = new Map<string, PortalQuestion["fieldType"]>([
  ["checkbox", "multiselect"],
  ["currency", "number"],
  ["date", "date"],
  ["dropdown", "select"],
  ["email", "email"],
  ["formattednumber", "number"],
  ["name", "text"],
  ["number", "number"],
  ["phone", "phone"],
  ["radio", "radio"],
  ["select", "select"],
  ["textarea", "textarea"],
  ["textbox", "textarea"],
]);

/**
 * The copy a Jobvite page shows when the employer has closed the posting.
 *
 * Prep's liveness check owns `closed` for a job (§8 step 1); the adapter reads the same copy so a fill never
 * starts on a page that has already said the posting is gone.
 */
export const JOBVITE_CLOSED =
  /no longer (?:accepting|available|open)|not accepting applications|position (?:has been )?(?:filled|closed)|this job (?:is|has been) closed/iu;

/**
 * Turns a Jobvite posting URL into the apply page that carries the consent gate and the preloaded field definitions.
 *
 * @param url The posting or apply URL.
 * @returns The apply URL, or null when the URL is not a Jobvite job page.
 */
export function jobviteApplyUrl(url: string) {
  let parsed: URL;

  try {
    parsed = new URL(url);
  } catch {
    return null;
  }

  if (!/\/job\/[^/]+/u.test(parsed.pathname)) {
    return null;
  }

  if (/\/apply\/?$/u.test(parsed.pathname)) {
    return parsed.toString();
  }

  parsed.pathname = `${parsed.pathname.replace(/\/+$/u, "")}/apply`;

  return parsed.toString();
}

/**
 * Whether a Jobvite page says the posting is closed.
 *
 * @param html The apply page's first HTML response.
 * @returns True when the page says the posting is closed.
 */
export function jobvitePageIsClosed(html: string) {
  return JOBVITE_CLOSED.test(html);
}

function cleanLabel(raw: string) {
  return raw.replaceAll(/\s+/gu, " ").trim();
}

function jsonValueAfter(source: string, marker: string) {
  const startIndex = jsonStartAfter(source, marker);

  if (startIndex === -1) {
    return null;
  }

  const open = source[startIndex];
  const close = open === "[" ? "]" : "}";
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let cursor = startIndex; cursor < source.length; cursor += 1) {
    const character = source[cursor];

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (character === "\\") {
        escaped = true;
      } else if (character === '"') {
        inString = false;
      }

      continue;
    }

    if (character === '"') {
      inString = true;
    } else if (character === open) {
      depth += 1;
    } else if (character === close) {
      depth -= 1;

      if (depth === 0) {
        return jsonBody(source.slice(startIndex, cursor + 1));
      }
    }
  }

  return null;
}

/**
 * Where a page's JSON payload for one key starts.
 *
 * A page can name the key in markup before the payload (Jobvite's Angular template mentions `applyFields` in an
 * attribute), so a bare key match is not enough: the key must be followed by `:` or `=` and then the JSON value.
 *
 * @param source The page's HTML.
 * @param marker The payload key.
 * @returns The index of the value's first `[` or `{`, or -1 when the page carries no such payload.
 */
function jsonStartAfter(source: string, marker: string) {
  let index = source.indexOf(marker);

  while (index !== -1) {
    let cursor = skipSpace(source, index + marker.length);

    // A JSON key closes its quote before the colon; markup that merely names the key has other text there.
    if (source[cursor] === '"') {
      cursor = skipSpace(source, cursor + 1);
    }

    if (source[cursor] === ":" || source[cursor] === "=") {
      cursor = skipSpace(source, cursor + 1);

      if (source[cursor] === "[" || source[cursor] === "{") {
        return cursor;
      }
    }

    index = source.indexOf(marker, index + marker.length);
  }

  return -1;
}

function skipSpace(source: string, from: number) {
  let cursor = from;

  while (cursor < source.length && /\s/u.test(source[cursor] ?? "")) {
    cursor += 1;
  }

  return cursor;
}

function jsonBody(body: string) {
  try {
    return parseJsonValue(body);
  } catch {
    return null;
  }
}

function jobviteQuestion(input: {
  fieldType: string;
  id: string;
  label: string;
  options: readonly string[];
  required: boolean;
}) {
  const fieldType = FIELD_TYPES.get(input.fieldType.toLowerCase()) ?? "text";
  const label = cleanLabel(input.label);

  if (label === "" || input.id === "") {
    return null;
  }

  const fieldName =
    fieldType === "radio" || fieldType === "multiselect"
      ? input.id
      : `input-${input.id}`;

  return {
    fieldName,
    fieldType,
    label,
    options:
      fieldType === "radio" ||
      fieldType === "select" ||
      fieldType === "multiselect"
        ? [...input.options]
        : [],
    required: input.required,
  } satisfies PortalQuestion;
}

function uniqueQuestions(questions: readonly (PortalQuestion | null)[]) {
  const seen = new Set<string>();
  const out: PortalQuestion[] = [];

  for (const question of questions) {
    if (question === null || seen.has(question.fieldName)) {
      continue;
    }

    seen.add(question.fieldName);
    out.push(question);
  }

  return out;
}

/**
 * Reads a Jobvite apply page's embedded `preloadedData`: the main personal-information fields and, when the
 * employer has them, the pre-screening questions on the next step.
 *
 * @param html The apply page's first HTML response.
 * @returns The form's questions, its signature and the controls it cannot fill.
 */
export function readJobviteFormHtml(html: string): SignedPortalFormRead {
  const applyFields = z
    .array(fieldSchema)
    .safeParse(jsonValueAfter(html, "applyFields"));

  const prescreen = prescreenSchema.safeParse(
    jsonValueAfter(html, "preScreeningFormFields"),
  );

  if (!applyFields.success || applyFields.data.length === 0) {
    return signedPortalFormRead({
      formLoaded: false,
      path: "jobvite_html",
      questions: [],
      unhandled: [],
    });
  }

  const main = applyFields.data.map((field) => {
    const id = field.viewFieldEId ?? field.fieldId;

    if (id === undefined) {
      return null;
    }

    return jobviteQuestion({
      fieldType: field.fieldType,
      id: String(id),
      label: field.name,
      options: (field.values ?? []).map((option) => option.value),
      required: field.required === true,
    });
  });

  const screening = prescreen.success
    ? prescreen.data.section.flatMap((section) =>
        section.element.flatMap((element) =>
          element.fields.map((field) =>
            jobviteQuestion({
              fieldType: field.fieldType,
              id: field.fieldId,
              label: field.name,
              options: (field.values ?? []).map((option) => option.value),
              required: field.required === true || element.required === true,
            }),
          ),
        ),
      )
    : [];

  return signedPortalFormRead({
    formLoaded: true,
    path: "jobvite_html",
    questions: uniqueQuestions([...main, ...screening]),
    unhandled: [],
  });
}

/**
 * Reads a Jobvite posting's form over HTTP from its apply page.
 *
 * @param postingUrl The posting URL.
 * @param fetcher The HTTP function; tests pass a fixture-backed one.
 * @returns The form, or null when the board answered with an error or a page that is not a Jobvite apply page.
 */
export async function fetchJobviteForm(
  postingUrl: string,
  fetcher: FormFetcher = fetchFormPage,
) {
  const url = jobviteApplyUrl(postingUrl) ?? postingUrl;

  return await readFormOverHttp(url, readJobviteFormHtml, fetcher);
}
