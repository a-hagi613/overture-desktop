/**
 * Hireology's HTTP reader (`docs/SPEC.md` §8 step 2).
 *
 * Ported from Overture `0f52307d:src/server/pipeline/wave1a-forms.ts` (`HIREOLOGY_LABELS`): Hireology serves the
 * application form in the posting page's first response, so prep reads it over HTTP. Its own label dictionary
 * keeps a control name (`first_name`) from leaking into a user-facing question, and the job and source controls
 * are never treated as questions.
 */

import { createPortalHtmlReader } from "../portal/reader.ts";

/** The one Hireology application form; a sign-in or search form beside it is never touched. */
export const HIREOLOGY_FORM_SELECTOR =
  "form[data-qa-id='apply-form'], form#application-form, form#applicationForm, form[action*='applications'], form[data-testid='application-form']";

/** Hireology's canonical labels, keyed by the control name it prints. */
export const HIREOLOGY_LABELS: ReadonlyMap<string, string> = new Map([
  ["first_name", "First name"],
  ["last_name", "Last name"],
  ["email", "Email"],
  ["phone", "Phone"],
  ["city", "City"],
  ["state", "State"],
  ["resume", "Resume"],
]);

const HIREOLOGY_SKIPPED_NAMES: ReadonlySet<string> = new Set([
  "job_id",
  "source",
]);

/** Hireology's HTTP form read, keyed by its own path. */
export const hireologyReader = createPortalHtmlReader({
  formMatch: (attributes) => attributes["data-qa-id"] === "apply-form",
  labels: HIREOLOGY_LABELS,
  path: "hireology",
  skipNames: HIREOLOGY_SKIPPED_NAMES,
});

/**
 * Reads a Hireology apply page's form from its first HTML response.
 *
 * @param rawHtml The apply page HTML.
 * @returns The form's questions, whether a form was found, and any control the read cannot fill.
 */
export const readHireologyFormHtml = hireologyReader.readHtml;
