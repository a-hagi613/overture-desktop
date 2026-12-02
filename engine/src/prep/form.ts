/**
 * The form a posting asks the applicant to fill (`docs/SPEC.md` §8 step 2).
 *
 * A field is what the page shows: its label, its control type, whether it is required, and the options a
 * select offers. Everything later in prep reads these fields and never the page again. The plan is cached by a
 * signature of its fields, so the same form is recognised on a second prep.
 */

import type { Ats } from "@overture/shared/ats";

/**
 * The control types a form can show. The engine treats the type as a promise about the answer's shape: an
 * option field must be answered with one of its options, never with free text.
 */
export const FORM_FIELD_TYPES = [
  "text",
  "textarea",
  "select",
  "multiselect",
  "radio",
  "checkbox",
  "file",
  "date",
  "number",
  "email",
  "phone",
  "url",
] as const;

export type FormFieldType = (typeof FORM_FIELD_TYPES)[number];

/** Whether an option field demands a value from its own option list. */
export const OPTION_FIELD_TYPES: readonly FormFieldType[] = [
  "select",
  "multiselect",
  "radio",
  "checkbox",
];

/**
 * Whether an answer to this field must come from the field's options.
 * @param fieldType The control type the form shows.
 * @returns True for select, multiselect, radio and checkbox.
 */
export function isOptionField(fieldType: FormFieldType): boolean {
  return OPTION_FIELD_TYPES.some((candidate) => candidate === fieldType);
}

/**
 * Whether a field takes prose a letter can answer. A letter never answers a select, a checkbox or a file
 * upload, so those are never sent to the writing step.
 * @param fieldType The control type the form shows.
 * @returns True for a text input or textarea.
 */
export function isProseField(fieldType: FormFieldType): boolean {
  return fieldType === "text" || fieldType === "textarea";
}

/** One answerable field of an application form, as read from the ATS. */
export interface FormField {
  /** Stable within one form: the control's name, made unique when the page repeats a name. */
  fieldId: string;
  /** The control name the page uses, kept for the filler. */
  fieldName: string;
  /** The question text a person reads. */
  label: string;
  fieldType: FormFieldType;
  required: boolean;
  /** The options an option field offers, in page order. */
  options: string[];
  /** The field's place in the form, from 0. */
  position: number;
}

/** Where a form plan came from. A browser read is the last resort (§8 step 2). */
export const FORM_READ_PATHS = [
  "greenhouse_questions_api",
  "ats_http_reader",
  "browser",
] as const;

export type FormReadPath = (typeof FORM_READ_PATHS)[number];

/** A parsed form, ready to answer. */
export interface FormPlan {
  readPath: FormReadPath;
  fields: FormField[];
}

/**
 * A step only the person can complete: an employer's email authentication, one-time code or identity check.
 *
 * The engine never creates an account, never asks for an email code and never verifies an identity. A family that
 * shows this gate before its form reports it, so prep parks the job in `needs_you` with a plain reason and submit
 * hands the open page to Live view. No card is ever built from the gate.
 */
export interface PersonGate {
  /** The `needs_you` reason the list shows: sign-in, a missing code, or an account that already exists. */
  reason: "login_failed" | "code_not_found" | "account_exists";
  /** Value-free copy naming the gate, safe for the timeline and Health. */
  detail: string;
}

/** The outcome of reading a form, or the reason it could not be read. */
export type FormRead =
  | { kind: "questions"; plan: FormPlan }
  /**
   * The family serves the form only inside a candidate session, and the page asked for that session instead.
   * Prep stops here: nothing is approved yet, so it creates no account and builds no card (issue #156).
   */
  | { kind: "sign_in_required"; detail: string }
  /** The page asks the person to authenticate, enter a code or verify an identity before the form (§8 step 2). */
  | { kind: "person_required"; gate: PersonGate; detail: string }
  | { kind: "unavailable"; detail: string };

/**
 * How one form read is addressed (`docs/SPEC.md` §7.2, §8 step 2).
 *
 * Greenhouse, Lever and Ashby publish a form per board token and posting id. Every hosted family (bundle B
 * onward) serves it at the employer's posting URL instead. A reader uses the coordinates its family has and
 * ignores the rest.
 */
export interface FormReadInput {
  /** The job's family; a reader that serves several families uses it to pick the board. */
  ats?: Ats | undefined;
  /** The board token or subdomain, for a family that addresses its form by tenant. */
  tenant: string;
  /** The board's posting id, for a family that addresses its form by posting. */
  postingId: string;
  /** The employer's posting URL (`jobs.apply_url`), which the URL-addressed families read. */
  url?: string | undefined;
}

/** A reader for one ATS family's form (`§8` step 2). */
export interface FormReader {
  /** The families this reader can read; absent means the Greenhouse questions API, the first reader. */
  supports?: (ats: Ats) => boolean;
  read: (input: FormReadInput) => Promise<FormRead>;
}

/**
 * Whether a reader can read one family's form.
 *
 * A reader that names no families is the original Greenhouse reader, so a family whose milestone has not shipped
 * stays `discovered` and gets no card (`§7.3`).
 * @param reader The reader prep was given.
 * @param ats The job's family.
 * @returns True when that family's form can be read.
 */
export function readerSupports(reader: FormReader, ats: Ats): boolean {
  return reader.supports?.(ats) ?? ats === "greenhouse";
}
