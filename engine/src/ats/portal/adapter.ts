/**
 * The deterministic hosted-form adapter every bundle C and D board shares (`docs/SPEC.md` §10.2–§10.5).
 *
 * Ported from Overture `0f52307d:src/server/dispatch/ats/browser-form.ts` and the per-board modules that only
 * supplied a selector (`manatal.ts`, `careerplug.ts`, `hireology.ts`, `softgarden.ts`, `join-com.ts`,
 * `hiringthing.ts`, `paylocity.ts`, `isolved-hire.ts`, `applicantpro.ts`, `catsone.ts`, `onlyfy.ts`, `herp.ts`),
 * trimmed to what happens before Submit. One adapter per board: it opens the board's one live form, writes only
 * the approved answers with human timing, uploads the approved resume, re-reads every control for the pre-submit
 * diff, reports a captcha, and recognises the board's own confirmation. Submitting stays P9's executor, so this
 * module never clicks a board's Submit control.
 */

import type { Ats } from "@overture/shared/ats";
import type { Page } from "playwright-core";

import type {
  AdapterField,
  AdapterFillFailure,
  AdapterFillReport,
  AdapterPlan,
  AdapterVerification,
  AtsAdapter,
} from "../index.ts";
import type { FormScope } from "../greenhouse/forms/engine.ts";

import { naturalPause } from "../../browser/humanize.ts";
import { fieldIdFor, resumeFieldOf } from "../greenhouse/adapter.ts";
import { openApplyForm } from "../greenhouse/apply-link.ts";
import { detectCaptcha } from "../greenhouse/captcha.ts";
import {
  CONFIRMATION_SOURCES,
  CONFIRMATION_WAIT_MS,
  fillField,
  norm,
  preflightForm,
  uploadFile,
} from "../greenhouse/forms/engine.ts";

/** What one board declares about its form. */
export interface PortalAdapterConfig {
  ats: Ats;
  /** The one live form selector the board owns; a second match fails closed. */
  formSelector: string;
  /** The board's own confirmation copy, appended to the shared English list. */
  confirmationSources?: readonly string[];
  /** The board's own posting-to-apply URL rule, when it serves the form on a separate route. */
  applyUrl?: (url: string) => string | null;
  /** Runs after navigation and before the form opens, e.g. to accept a consent gate. */
  prepare?: (page: Page) => Promise<void>;
}

const isFileField = (field: AdapterField) => field.fieldType === "file";

const isBlankAnswer = (field: AdapterField) =>
  field.answer === null || norm(field.answer) === "";

const failureFor = (field: AdapterField): AdapterFillFailure => ({
  fieldName: field.fieldName,
  fieldType: field.fieldType,
  label: field.label,
});

/**
 * Navigates to the board's apply route, when it has one, and lets the board settle its own gate.
 *
 * @param page The page the driver opened.
 * @param plan The approved plan, whose URL is the posting the user approved.
 * @param config The board's form contract.
 */
async function openTarget(
  page: Page,
  plan: AdapterPlan,
  config: PortalAdapterConfig,
) {
  const target = config.applyUrl?.(plan.url) ?? plan.url;
  const current = page.url();

  if (current !== target) {
    await page.goto(target, { waitUntil: "domcontentloaded" });
  }

  await config.prepare?.(page);
}

/**
 * Writes one planned answer, matching the control by name first and by its printed label second.
 *
 * @param scope The one verified form.
 * @param field The approved field.
 * @returns True when the live control took the answer.
 */
async function writeAnswer(scope: FormScope, field: AdapterField) {
  const fieldId = await fieldIdFor(scope, field);

  if (fieldId === null) {
    return false;
  }

  return await fillField(scope, fieldId, field.answer ?? "");
}

/**
 * Opens the board's form and writes every approved answer, with human typing and pauses (`§10.2`).
 *
 * The resume is uploaded after the text controls, because a board's resume parser can re-render the form and
 * would otherwise wipe a field that was already filled.
 *
 * @param page The page the driver opened.
 * @param plan The approved answers, options and resume.
 * @param config The board's form contract.
 * @returns What was filled, skipped and refused.
 */
export async function fillPortalForm(
  page: Page,
  plan: AdapterPlan,
  config: PortalAdapterConfig,
): Promise<AdapterFillReport> {
  await openTarget(page, plan, config);

  const scope = await openApplyForm(page, config.formSelector);

  if (scope === null) {
    return { failures: [], filled: 0, formFound: false, skipped: 0 };
  }

  const failures: AdapterFillFailure[] = [];
  let filled = 0;
  let skipped = 0;

  const fillFrom: (index: number) => Promise<void> = async (index) => {
    const field = plan.fields[index];

    if (field === undefined) {
      return;
    }

    if (isFileField(field)) {
      await fillFrom(index + 1);

      return;
    }

    if (isBlankAnswer(field)) {
      if (field.required) {
        failures.push(failureFor(field));
      } else {
        skipped += 1;
      }
    } else if (await writeAnswer(scope, field)) {
      filled += 1;
      await naturalPause(page);
    } else {
      failures.push(failureFor(field));
    }

    await fillFrom(index + 1);
  };

  await fillFrom(0);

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
 * Re-reads every filled control and diffs it against the approved plan (`§10.4`), and reports a visible captcha
 * (`§10.5`).
 *
 * @param page The page the fill ran on.
 * @param plan The approved answers, options and resume.
 * @param config The board's form contract.
 * @returns The verdict plus the captcha signal; Submit is allowed only for `ok` with no captcha.
 */
export async function verifyPortalForm(
  page: Page,
  plan: AdapterPlan,
  config: PortalAdapterConfig,
): Promise<AdapterVerification> {
  const captcha = await detectCaptcha(page);
  const resumeField = resumeFieldOf(plan);

  const expectations = plan.fields.map((field) => ({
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
  }));

  const verdict = await preflightForm(page, expectations, config.formSelector);

  return {
    captcha,
    outcome: verdict.outcome,
    problems: verdict.problems,
  };
}

/**
 * Recognises the board's confirmation after a submit (`§10.2`): its own thank-you copy, seen once the form is
 * gone. A page that still shows the form has not confirmed, whatever text it also carries.
 *
 * @param page The page after the submit click.
 * @param config The board's form contract.
 * @returns True when the board confirmed the application.
 */
export async function readPortalConfirmation(
  page: Page,
  config: PortalAdapterConfig,
) {
  const sources = [
    ...CONFIRMATION_SOURCES,
    ...(config.confirmationSources ?? []),
  ];

  try {
    await page.waitForFunction(
      (input: { sources: readonly string[]; selector: string }) =>
        document.querySelector(input.selector) === null &&
        input.sources.some((source) =>
          new RegExp(source, "iu").test(document.body.textContent),
        ),
      { selector: config.formSelector, sources },
      { timeout: CONFIRMATION_WAIT_MS },
    );

    return true;
  } catch {
    return false;
  }
}

/**
 * Builds one board's adapter from the parts it declares.
 *
 * @param config The board's form contract.
 * @returns The adapter registered in `engine/src/ats/index.ts`.
 */
export function createPortalAdapter(config: PortalAdapterConfig): AtsAdapter {
  return {
    ats: config.ats,
    captcha: detectCaptcha,
    confirmation: async (page) => await readPortalConfirmation(page, config),
    fill: async (page, plan) => await fillPortalForm(page, plan, config),
    formSelector: config.formSelector,
    verify: async (page, plan) => await verifyPortalForm(page, plan, config),
  };
}
