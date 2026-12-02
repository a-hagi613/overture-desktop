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
 * The Breezy HTTP reader (`docs/SPEC.md` §7.3, §8 step 2).
 *
 * Ported from Overture `0f52307d:src/server/pipeline/breezy-form.ts` and
 * `src/server/pipeline/wave1a-forms.ts`. Breezy renders its application form in React from the `#portal-data`
 * payload it ships with the apply page, so the questionnaire — every question, its type, its options and its
 * required flag — is readable over HTTP from that one script block.
 */

/** Breezy's one application root; a page with a second form fails closed. */
export const BREEZY_FORM_SELECTOR =
  "form#application-form, form.application-form, form[data-testid='application-form']";

const QUESTION_ID = "_id";

const cleanOption = (value: string) => value.replaceAll(/\s+/gu, " ").trim();

const portalQuestionSchema = z.object({
  [QUESTION_ID]: z.union([z.string(), z.number()]).optional(),
  options: z
    .array(
      z.union([
        z.string().transform(cleanOption),
        z
          .object({ text: z.string().optional() })
          .transform((value) => cleanOption(value.text ?? "")),
      ]),
    )
    .optional(),
  required: z.boolean().optional(),
  text: z.string().optional(),
  type: z
    .union([
      z.string().transform((value) => value.trim().toLowerCase()),
      z
        .object({ id: z.string().optional() })
        .transform((value) => (value.id ?? "").trim().toLowerCase()),
    ])
    .optional(),
});

const portalGroupSchema = portalQuestionSchema.extend({
  questions: z.array(portalQuestionSchema).optional(),
});

const portalDataSchema = z.object({
  data: z.object({
    questions: z.array(portalGroupSchema).optional(),
  }),
});

const PORTAL_DATA =
  /<script[^>]*id="portal-data"[^>]*>(?<json>[\s\S]*?)<\/script>/iu;

const FIELD_TYPES: ReadonlyMap<string, PortalQuestion["fieldType"]> = new Map([
  ["boolean", "radio"],
  ["checkboxes", "multiselect"],
  ["date", "date"],
  ["dropdown", "select"],
  ["email", "email"],
  ["file", "file"],
  ["longtext", "textarea"],
  ["multiple_choice", "radio"],
  ["multiplechoice", "radio"],
  ["multiselect", "multiselect"],
  ["number", "number"],
  ["phone", "phone"],
  ["radio", "radio"],
  ["select", "select"],
  ["singleselect", "select"],
  ["tel", "phone"],
  ["text", "text"],
  ["textarea", "textarea"],
  ["upload", "file"],
  ["url", "url"],
  ["yesno", "radio"],
]);

/**
 * Breezy serves the posting at `/p/{id}-{slug}` and the form at its `/apply` suffix.
 *
 * @param url A posting or apply URL, absolute.
 * @returns The apply URL, or null when the URL is not a Breezy posting.
 */
export function breezyApplyUrl(url: string) {
  let parsed: URL;

  try {
    parsed = new URL(url);
  } catch {
    return null;
  }

  const path = parsed.pathname.replace(/\/+$/u, "");

  if (!/^\/p\/[^/]+(?:\/apply)?$/u.test(path)) {
    return null;
  }

  return `${parsed.origin}${path.endsWith("/apply") ? path : `${path}/apply`}${parsed.search}`;
}

function questionFrom(
  raw: z.output<typeof portalQuestionSchema>,
  position: number,
  unhandled: string[],
) {
  const label = cleanOption(raw.text ?? "");

  if (label === "") {
    return null;
  }

  const rawType = raw.type ?? "";
  const fieldType = FIELD_TYPES.get(rawType);

  if (fieldType === undefined) {
    unhandled.push(`${label}: ${rawType === "" ? "unknown" : rawType}`);

    return null;
  }

  const fieldName =
    String(raw[QUESTION_ID] ?? "").trim() || `question_${String(position + 1)}`;

  const options = (raw.options ?? []).filter((text) => text !== "");

  return {
    fieldName,
    fieldType,
    label,
    options:
      fieldType === "radio" && options.length === 0 ? ["Yes", "No"] : options,
    required: raw.required === true,
  } satisfies PortalQuestion;
}

/**
 * Reads Breezy's questionnaire from the `#portal-data` payload on its apply page.
 *
 * @param html The server response for a Breezy posting's apply page.
 * @returns The questions and signature, or null when the page has no readable payload.
 */
export function readBreezyFormHtml(html: string): SignedPortalFormRead | null {
  const match = PORTAL_DATA.exec(html);

  if (match?.groups?.["json"] === undefined) {
    return null;
  }

  const json = jsonBody(match.groups["json"]);

  if (json === null) {
    return null;
  }

  const parsed = portalDataSchema.safeParse(json);

  if (!parsed.success) {
    return null;
  }

  const unhandled: string[] = [];
  const questions: PortalQuestion[] = [];
  const seen = new Set<string>();

  for (const group of parsed.data.data.questions ?? []) {
    const entries = group.questions ?? [group];

    for (const entry of entries) {
      const question = questionFrom(entry, questions.length, unhandled);

      if (question === null || seen.has(question.fieldName)) {
        continue;
      }

      seen.add(question.fieldName);
      questions.push(question);
    }
  }

  if (questions.length === 0) {
    return null;
  }

  return signedPortalFormRead({
    formLoaded: true,
    path: "breezy_json",
    questions,
    unhandled,
  });
}

function jsonBody(body: string) {
  try {
    return parseJsonValue(body);
  } catch {
    return null;
  }
}

/**
 * Reads a Breezy posting's questionnaire over HTTP from its apply page.
 *
 * @param postingUrl The posting URL.
 * @param fetcher The HTTP function; tests pass a fixture-backed one.
 * @returns The questions, or null when the page answered without a readable payload.
 */
export async function fetchBreezyForm(
  postingUrl: string,
  fetcher: FormFetcher = fetchFormPage,
) {
  const url = breezyApplyUrl(postingUrl) ?? postingUrl;

  return await readFormOverHttp(url, readBreezyFormHtml, fetcher);
}
