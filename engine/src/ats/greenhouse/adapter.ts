import type { Page } from "playwright-core";

import type {
  AdapterFillFailure,
  AdapterFillReport,
  AdapterPlan,
  AdapterProblem,
  AdapterVerification,
  AtsAdapter,
  AdapterField,
} from "../index.ts";
import type { FormScope, LiveFormExpectation } from "./forms/engine.ts";

import { naturalPause } from "../../browser/humanize.ts";
import { openApplyForm } from "./apply-link.ts";
import { detectCaptcha } from "./captcha.ts";
import {
  fillField,
  norm,
  preflightForm,
  readConfirmation,
  uploadFile,
} from "./forms/engine.ts";

/**
 * The Greenhouse filler and verifier, on the driver-agnostic `Page` (`docs/SPEC.md` §10.2–§10.5).
 *
 * Ported from Overture `0f52307d:src/server/dispatch/ats/greenhouse.ts` plus the shared form engine, trimmed to
 * what happens before Submit: read the hosted form, write the approved answers with human timing, upload the
 * approved resume, then re-read every control and diff it against the plan. Submitting is P9's executor, and this
 * adapter never clicks the board's Submit button.
 */

/**
 * Greenhouse served `#application-form` for years and still serves the classic `#application_form` on some
 * boards and embed versions. Both name the same one form; a page with either root is scoped identically, and a
 * page with two matching roots fails closed in `openApplyForm`.
 */
export const GREENHOUSE_FORM_SELECTOR =
  "form#application-form, form#application_form";

const RESUME_LABEL = /resume|cv|curriculum/iu;

const isFileField = (field: AdapterField) => field.fieldType === "file";

const isResumeField = (field: AdapterField) =>
  isFileField(field) &&
  RESUME_LABEL.test(`${field.label} ${field.fieldName ?? ""}`);

/**
 * The file control the approved resume belongs to: the plan's own name first, then the resume-labelled field,
 * then the only upload on the form.
 *
 * @param plan The approved plan.
 * @returns The planned upload field, or null when the form has none.
 */
export function resumeFieldOf(plan: AdapterPlan): AdapterField | null {
  const files = plan.fields.filter(isFileField);

  return (
    files.find(
      (field) =>
        field.fieldName !== null && field.fieldName === plan.resume?.fieldName,
    ) ??
    files.find((field) => isResumeField(field)) ??
    (files.length === 1 ? (files[0] ?? null) : null)
  );
}

async function labelTexts(scope: FormScope) {
  return scope.root.evaluate((root) =>
    [...root.querySelectorAll("label")].map((label) => ({
      forId: label.getAttribute("for"),
      text: label.textContent.replaceAll(/\s+/gu, " ").trim(),
    })),
  );
}

const withoutMarker = (text: string) => norm(text.replaceAll("*", ""));

/**
 * The control name a planned field maps to. A plan that already knows the control name uses it; otherwise the
 * label Greenhouse printed is matched exactly, then partially, ignoring the required marker the board adds.
 *
 * @param scope The one verified form.
 * @param field The planned field.
 * @returns The control id/name, or null when no control matches.
 */
export async function fieldIdFor(scope: FormScope, field: AdapterField) {
  if (field.fieldName !== null && field.fieldName !== "") {
    return field.fieldName;
  }

  const wanted = withoutMarker(field.label);
  const labels = await labelTexts(scope);

  const exact = labels.find((label) => withoutMarker(label.text) === wanted);

  const partial = labels.find((label) =>
    withoutMarker(label.text).includes(wanted),
  );

  return (exact ?? partial)?.forId ?? null;
}

const toExpectation = (
  plan: AdapterPlan,
  field: AdapterField,
  resumeField: AdapterField | null,
): LiveFormExpectation => ({
  answer: field.answer,
  fieldName: field.fieldName,
  fieldType: field.fieldType,
  file:
    plan.resume !== null && resumeField === field
      ? { name: plan.resume.filename, size: plan.resume.bytes.byteLength }
      : null,
  label: field.label,
  options: [...field.options],
  required: field.required,
});

const failureFor = (field: AdapterField): AdapterFillFailure => ({
  fieldName: field.fieldName,
  fieldType: field.fieldType,
  label: field.label,
});

const isBlankAnswer = (field: AdapterField) =>
  field.answer === null || norm(field.answer) === "";

/**
 * Opens the Greenhouse form and writes every approved answer, with human typing and pauses (§10.2).
 *
 * The resume is uploaded after the text controls, mirroring Overture: a board's resume parser can re-render the
 * form, and doing it last means it cannot wipe a field that was already filled.
 *
 * @param page The page the driver opened.
 * @param plan The approved answers, options and resume.
 * @returns What was filled, skipped and refused.
 */
export async function fillGreenhouseForm(
  page: Page,
  plan: AdapterPlan,
): Promise<AdapterFillReport> {
  const scope = await openApplyForm(page, GREENHOUSE_FORM_SELECTOR);

  if (scope === null) {
    return { failures: [], filled: 0, formFound: false, skipped: 0 };
  }

  const failures: AdapterFillFailure[] = [];
  let filled = 0;
  let skipped = 0;

  const fillAt = async (index: number): Promise<void> => {
    const field = plan.fields[index];

    if (field === undefined) {
      return;
    }

    if (field.fieldType !== "file") {
      if (isBlankAnswer(field)) {
        if (field.required) {
          failures.push(failureFor(field));
        } else {
          skipped += 1;
        }
      } else {
        const fieldId = await fieldIdFor(scope, field);

        if (fieldId === null) {
          failures.push(failureFor(field));
        } else {
          const written = await fillField(scope, fieldId, field.answer ?? "");

          if (written) {
            filled += 1;
          } else {
            failures.push(failureFor(field));
          }

          await naturalPause(page);
        }
      }
    }

    await fillAt(index + 1);
  };

  await fillAt(0);

  const resumeField = resumeFieldOf(plan);

  if (plan.resume !== null) {
    const resumeId =
      plan.resume.fieldName ??
      (resumeField === null ? null : await fieldIdFor(scope, resumeField));

    const uploaded =
      resumeId !== null &&
      (await uploadFile(scope, resumeId, {
        bytes: plan.resume.bytes,
        mimeType: "application/pdf",
        name: plan.resume.filename,
      }));

    if (uploaded) {
      filled += 1;
    } else if (resumeField !== null) {
      failures.push(failureFor(resumeField));
    }
  }

  return { failures, filled, formFound: true, skipped };
}

/**
 * Re-reads every filled control and diffs it against the approved plan (§10.4), and reports a visible captcha
 * (§10.5).
 *
 * @param page The page the fill ran on.
 * @param plan The approved answers, options and resume.
 * @returns The verdict plus the captcha signal; Submit is allowed only for `ok` with no captcha.
 */
export async function verifyGreenhouseForm(
  page: Page,
  plan: AdapterPlan,
): Promise<AdapterVerification> {
  const captcha = await detectCaptcha(page);
  const resumeField = resumeFieldOf(plan);

  const expectations = plan.fields.map((field) =>
    toExpectation(plan, field, resumeField),
  );

  const verdict = await preflightForm(
    page,
    expectations,
    GREENHOUSE_FORM_SELECTOR,
  );

  const problems: AdapterProblem[] = verdict.problems.map((problem) => ({
    answer: problem.answer,
    fieldName: problem.fieldName,
    fieldType: problem.fieldType,
    kind: problem.kind,
    label: problem.label,
    options: problem.options,
    unexpected: problem.unexpected,
  }));

  return { captcha, outcome: verdict.outcome, problems };
}

/**
 * Recognises Greenhouse's confirmation page after a submit (§10.2): the posting's `/confirmation` path, or the
 * board's thank-you text once the form is gone.
 *
 * @param page The page after the submit click.
 * @param jobUrl The posting URL the form belongs to.
 * @returns True when the board confirmed the application.
 */
export async function readGreenhouseConfirmation(page: Page, jobUrl: string) {
  const path = `${new URL(jobUrl).pathname.replace(/\/+$/u, "")}/confirmation`;

  return await readConfirmation(page, path);
}

/** The Greenhouse adapter registered in `engine/src/ats/index.ts`. */
export const greenhouseAdapter: AtsAdapter = {
  ats: "greenhouse",
  captcha: detectCaptcha,
  confirmation: readGreenhouseConfirmation,
  fill: fillGreenhouseForm,
  formSelector: GREENHOUSE_FORM_SELECTOR,
  verify: verifyGreenhouseForm,
};
