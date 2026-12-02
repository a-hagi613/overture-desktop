import type { Page } from "playwright-core";

import type {
  AdapterField,
  AdapterFillFailure,
  AdapterFillReport,
  AdapterPlan,
  AdapterProblem,
  AdapterVerification,
} from "./index.ts";
import type {
  FormScope,
  LiveFormExpectation,
} from "./greenhouse/forms/engine.ts";

import { naturalPause } from "../browser/humanize.ts";
import { detectCaptcha } from "./greenhouse/captcha.ts";
import {
  controlById,
  fillField,
  norm,
  openForm,
  preflightForm,
  uploadFile,
} from "./greenhouse/forms/engine.ts";

/**
 * The fill and verify half every account-family adapter shares (`docs/SPEC.md` §10.2–§10.5).
 *
 * Workday and SuccessFactors differ in their selectors, their control names and their confirmation signals;
 * the work itself is the same: open the one application step, write each approved answer with human timing,
 * upload the approved resume last (a board's resume parser re-renders the step), then re-read every control and
 * diff it against the plan. Keeping that in one place means the two adapters cannot drift on the §10.4 rules,
 * and neither of them ever clicks Submit (§2.8).
 */

const RESUME_LABEL = /resume|cv|curriculum/iu;

const isFileField = (field: AdapterField) => field.fieldType === "file";

const isResumeField = (field: AdapterField) =>
  isFileField(field) &&
  RESUME_LABEL.test(`${field.label} ${field.fieldName ?? ""}`);

const isBlankAnswer = (field: AdapterField) =>
  field.answer === null || norm(field.answer) === "";

const failureFor = (field: AdapterField): AdapterFillFailure => ({
  fieldName: field.fieldName,
  fieldType: field.fieldType,
  label: field.label,
});

const withoutMarker = (text: string) => norm(text.replaceAll("*", ""));

/**
 * The file control the approved resume belongs to: the plan's own name first, then the resume-labelled field,
 * then the only upload on the step.
 *
 * @param plan The approved plan.
 * @returns The planned upload field, or null when the step has none.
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

/**
 * The control a planned field maps to when the plan names it: its control name first, then the label the board
 * printed (exactly, then partially), ignoring the required marker the board adds.
 *
 * @param scope The one verified step container.
 * @param field The planned field.
 * @returns The control id, or null when no control matches.
 */
export async function formFieldIdFor(
  scope: FormScope,
  field: AdapterField,
): Promise<string | null> {
  if (field.fieldName !== null && field.fieldName !== "") {
    const direct = controlById(scope, field.fieldName);

    if ((await direct.count()) > 0) {
      return field.fieldName;
    }
  }

  const wanted = withoutMarker(field.label);
  const labels = await labelTexts(scope);

  const exact = labels.find((label) => withoutMarker(label.text) === wanted);

  const partial = labels.find((label) =>
    withoutMarker(label.text).includes(wanted),
  );

  return (exact ?? partial)?.forId ?? null;
}

/** How one family's step page is found and how its controls are named. */
export interface FamilyFormOptions {
  /** The one live step selector the family owns. */
  formSelector: string;
  /** Resolves a control name; defaults to `formFieldIdFor`. */
  resolveFieldId?: (
    scope: FormScope,
    field: AdapterField,
  ) => Promise<string | null>;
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

/**
 * Opens the family's application step and writes every approved answer, with human typing and pauses (§10.2).
 *
 * @param page The page the driver opened.
 * @param plan The approved answers, options and resume.
 * @param options The family's step selector and control resolver.
 * @returns What was filled, skipped and refused.
 */
export async function fillFamilyForm(
  page: Page,
  plan: AdapterPlan,
  options: FamilyFormOptions,
): Promise<AdapterFillReport> {
  const scope = await openForm(page, options.formSelector);

  if (scope === null) {
    return { failures: [], filled: 0, formFound: false, skipped: 0 };
  }

  const resolve = options.resolveFieldId ?? formFieldIdFor;
  const failures: AdapterFillFailure[] = [];
  let filled = 0;
  let skipped = 0;

  const fillAt = async (index: number): Promise<void> => {
    const field = plan.fields[index];

    if (field === undefined) {
      return;
    }

    if (!isFileField(field)) {
      if (isBlankAnswer(field)) {
        if (field.required) {
          failures.push(failureFor(field));
        } else {
          skipped += 1;
        }
      } else {
        const fieldId = await resolve(scope, field);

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
      (resumeField === null ? null : await resolve(scope, resumeField));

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
 * @param options The family's step selector.
 * @returns The verdict plus the captcha signal; Submit is allowed only for `ok` with no captcha.
 */
export async function verifyFamilyForm(
  page: Page,
  plan: AdapterPlan,
  options: FamilyFormOptions,
): Promise<AdapterVerification> {
  const captcha = await detectCaptcha(page);
  const resumeField = resumeFieldOf(plan);

  const expectations = plan.fields.map((field) =>
    toExpectation(plan, field, resumeField),
  );

  const verdict = await preflightForm(page, expectations, options.formSelector);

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
