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
  AdapterProblem,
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
  /** Runs after navigation and before the form opens, e.g. to accept a consent gate. Returns false to refuse. */
  prepare?: (
    page: Page,
  ) => Promise<boolean | undefined> | Promise<void> | boolean;
  /** The page-level resume input for boards that portal it outside the form (Jobvite). */
  pageResumeSelector?: string;
  /** Copy the board shows when the employer has closed the posting; a fill never starts on that page. */
  closed?: RegExp;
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
 * @returns False when the posting is closed or the board's gate refused, so nothing is filled.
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

  if (config.closed !== undefined && (await pageSays(page, config.closed))) {
    return false;
  }

  return (await config.prepare?.(page)) !== false;
}

async function pageSays(page: Page, pattern: RegExp) {
  const text = await page
    .locator("body")
    .textContent()
    .catch(() => null);

  return pattern.test(text ?? "");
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
 * Uploads the approved resume into the board's resume control: the page-level control a board portals outside
 * the form when it declares one, otherwise the one file input the plan's resume belongs to.
 *
 * @param page The page the driver opened.
 * @param scope The one verified form.
 * @param plan The approved answers and resume.
 * @param config The board's form contract.
 * @param resumeField The planned upload field, when the plan has one.
 * @returns True when the file landed in a control.
 */
async function uploadResume(
  page: Page,
  scope: FormScope,
  plan: AdapterPlan,
  config: PortalAdapterConfig,
  resumeField: AdapterField | null,
) {
  if (plan.resume === null) {
    return true;
  }

  if (config.pageResumeSelector !== undefined) {
    const input = page.locator(config.pageResumeSelector).first();

    if ((await input.count()) === 0) {
      return false;
    }

    try {
      await input.setInputFiles({
        buffer: Buffer.from(plan.resume.bytes),
        mimeType: "application/pdf",
        name: plan.resume.filename,
      });
    } catch {
      return false;
    }

    return true;
  }

  const resumeId =
    plan.resume.fieldName ??
    (resumeField === null ? null : await fieldIdFor(scope, resumeField));

  return (
    resumeId !== null &&
    (await uploadFile(scope, resumeId, {
      bytes: plan.resume.bytes,
      mimeType: "application/pdf",
      name: plan.resume.filename,
    }))
  );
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
  if (!(await openTarget(page, plan, config))) {
    return { failures: [], filled: 0, formFound: false, skipped: 0 };
  }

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
    const uploaded = await uploadResume(page, scope, plan, config, resumeField);

    if (uploaded) {
      filled += 1;
    } else {
      failures.push(
        resumeField === null
          ? {
              fieldName: plan.resume.fieldName,
              fieldType: "file",
              label: "Resume",
            }
          : failureFor(resumeField),
      );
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

  const expectations = plan.fields
    .filter(
      (field) =>
        !(config.pageResumeSelector !== undefined && isFileField(field)),
    )
    .map((field) => ({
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

  if (
    plan.resume !== null &&
    resumeField === null &&
    config.pageResumeSelector === undefined
  ) {
    expectations.push({
      answer: null,
      fieldName: plan.resume.fieldName,
      fieldType: "file",
      file: {
        name: plan.resume.filename,
        size: plan.resume.bytes.byteLength,
      },
      label: "Resume",
      options: [],
      required: true,
    });
  }

  const verdict = await preflightForm(page, expectations, config.formSelector);

  const problems: AdapterProblem[] = [...verdict.problems];

  if (config.pageResumeSelector !== undefined) {
    const finding = await pageResumeProblem(
      page,
      plan,
      config.pageResumeSelector,
    );

    if (finding !== null) {
      problems.push(finding);
    }
  }

  const outcome: AdapterVerification["outcome"] =
    verdict.outcome === "ok" && problems.length > 0
      ? "form_changed"
      : verdict.outcome;

  return { captcha, outcome, problems };
}

/**
 * Diffs a page-level resume control against the approved resume (`§10.4`).
 *
 * @param page The page the fill ran on.
 * @param plan The approved answers and resume.
 * @param selector The page-level upload selector.
 * @returns The file mismatch, or null when the control holds the approved file.
 */
async function pageResumeProblem(
  page: Page,
  plan: AdapterPlan,
  selector: string,
): Promise<AdapterProblem | null> {
  if (plan.resume === null) {
    return null;
  }

  const live = await page
    .locator(selector)
    .first()
    .evaluate((element) => {
      if (
        !(element instanceof HTMLInputElement) ||
        element.type !== "file" ||
        element.files?.length !== 1
      ) {
        return null;
      }

      const [file] = [...element.files];

      return file === undefined ? null : { name: file.name, size: file.size };
    })
    .catch(() => null);

  if (
    live !== null &&
    live.name === plan.resume.filename &&
    live.size === plan.resume.bytes.byteLength
  ) {
    return null;
  }

  return {
    answer: plan.resume.filename,
    fieldName: selector,
    fieldType: "file",
    kind: "file_mismatch",
    label: "Resume",
    options: [],
    unexpected: false,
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
