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
  "form#application-form, form.application-form, form[data-testid='application-form'], form:has(input[name='cName']):has(input[name='cEmail'])";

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

const formSettingSchema = z.record(
  z.string(),
  z.union([z.string(), z.boolean()]),
);

const positionSchema = z.object({
  application_form: formSettingSchema.optional(),
  locations: z
    .array(
      z
        .object({ name: z.string().optional() })
        .transform((value) => cleanOption(value.name ?? "")),
    )
    .optional(),
});

const portalDataSchema = z.object({
  data: z.object({
    application_form: formSettingSchema.optional(),
    position: positionSchema.optional(),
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
  fieldNameOverride?: string,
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
    fieldNameOverride ??
    (String(raw[QUESTION_ID] ?? "").trim() ||
      `question_${String(position + 1)}`);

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
 * One of Breezy's standard controls, named and labelled as the live React form renders it.
 *
 * @param key The posting's `application_form` setting key that switches the control on.
 */
interface BreezyBaseField {
  key: string;
  fieldName: string;
  fieldType: PortalQuestion["fieldType"];
  label: string;
  /** True when the control is always part of the form, whatever the posting's setting says. */
  always?: boolean;
}

/**
 * The base controls every live Breezy apply form renders before its questionnaire. Their names come from the
 * React form itself (`cName`, `cEmail`, `cPhoneNumber`, `cAddress`, `cLocation`, `cSummary`, `cCoverLetter`,
 * `cResume`); the posting's `application_form` settings decide which are shown and which are required.
 */
const BASE_FIELDS: readonly BreezyBaseField[] = [
  {
    always: true,
    fieldName: "cName",
    fieldType: "text",
    key: "name",
    label: "Full Name",
  },
  {
    always: true,
    fieldName: "cEmail",
    fieldType: "email",
    key: "email_address",
    label: "Email Address",
  },
  {
    fieldName: "cPhoneNumber",
    fieldType: "phone",
    key: "phone_number",
    label: "Phone Number",
  },
  {
    fieldName: "cAddress",
    fieldType: "text",
    key: "address",
    label: "Address",
  },
  {
    fieldName: "cLocation",
    fieldType: "select",
    key: "preferred_location",
    label: "Which location are you applying for",
  },
  {
    fieldName: "cSummary",
    fieldType: "textarea",
    key: "summary",
    label: "Experience Summary",
  },
  {
    fieldName: "cCoverLetter",
    fieldType: "textarea",
    key: "cover_letter",
    label: "Cover Letter",
  },
  {
    fieldName: "cResume",
    fieldType: "file",
    key: "resume",
    label: "Resume",
  },
];

/**
 * The posting's setting for one base control: hidden, required or optional.
 *
 * @param settings The `application_form` map from the posting payload.
 * @param key The setting key.
 * @param fallback What an absent key means for this control.
 * @returns The normalized setting.
 */
function settingFor(
  settings: Readonly<Record<string, string | boolean>>,
  key: string,
  fallback: "required" | "optional",
) {
  const parsed = z.string().safeParse(settings[key]);
  const raw = parsed.success ? parsed.data.trim().toLowerCase() : "";

  if (raw === "hidden") {
    return "hidden";
  }

  if (raw === "required") {
    return "required";
  }

  if (raw === "optional") {
    return "optional";
  }

  return fallback;
}

/**
 * The base controls one posting's settings ask for, in the order the live form renders them.
 *
 * @param settings The posting's `application_form` map.
 * @param locations The posting's own location names, for the live select's options.
 * @returns The base questions the filler must answer.
 */
function baseQuestions(
  settings: Readonly<Record<string, string | boolean>>,
  locations: readonly string[],
) {
  const questions: PortalQuestion[] = [];

  for (const field of BASE_FIELDS) {
    const setting =
      field.always === true
        ? "required"
        : settingFor(settings, field.key, "optional");

    if (setting === "hidden") {
      continue;
    }

    const options =
      field.fieldName === "cLocation"
        ? locations.filter((name) => name !== "")
        : [];

    if (field.fieldName === "cLocation" && options.length === 0) {
      continue;
    }

    questions.push({
      fieldName: field.fieldName,
      fieldType: field.fieldType,
      label: field.label,
      options,
      required: setting === "required",
    });
  }

  return questions;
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

  const settings =
    parsed.data.data.application_form ??
    parsed.data.data.position?.application_form;

  const locations = parsed.data.data.position?.locations ?? [];

  if (settings !== undefined) {
    for (const question of baseQuestions(settings, locations)) {
      seen.add(question.fieldName);
      questions.push(question);
    }
  }

  for (const group of parsed.data.data.questions ?? []) {
    const entries = group.questions ?? [group];

    const sectionId =
      group.questions === undefined
        ? ""
        : String(group[QUESTION_ID] ?? "").trim();

    for (const [index, entry] of entries.entries()) {
      const question = questionFrom(
        entry,
        questions.length,
        unhandled,
        sectionId === ""
          ? undefined
          : `section_${sectionId}_question_${String(index)}`,
      );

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
