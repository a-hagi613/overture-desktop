import type { Page } from "playwright-core";

import type { Ats } from "@overture/shared/ats";

import type {
  AdapterField,
  AdapterFillFailure,
  AdapterFillReport,
  AdapterPlan,
  AdapterProblem,
  AdapterVerification,
  AtsAdapter,
} from "../index.ts";
import type {
  FormScope,
  LiveFormExpectation,
} from "../greenhouse/forms/engine.ts";

import { naturalPause } from "../../browser/humanize.ts";
import { openApplyForm } from "../greenhouse/apply-link.ts";
import { detectCaptcha } from "../greenhouse/captcha.ts";
import {
  fillField,
  norm,
  preflightForm,
  uploadFile,
} from "../greenhouse/forms/engine.ts";
import type { ConfirmationSignal } from "./confirmation.ts";
import { waitForConfirmation } from "./confirmation.ts";

/**
 * The hosted application form shared by bundle A (`docs/SPEC.md` §10.2–§10.5).
 *
 * Ported from Overture `0f52307d:src/server/dispatch/ats/{hosted,browser-form}.ts` and trimmed to what happens
 * before Submit: open the one verified form, upload the approved resume, write every approved answer, then
 * re-read the controls and diff them against the plan. Each family supplies only what differs: its form
 * selector, its apply URL, how it names the resume slot, its confirmation signal and any widget the shared
 * filler cannot drive.
 */

/** The resume slot a family's form uses. */
export interface ResumeInputConfig {
  /** The control name the board gives its resume upload. */
  fieldName?: string | null | undefined;
  /** Names and labels that identify a resume control when the plan does not know its name. */
  pattern?: RegExp | undefined;
  /** Accept the only file input on the form when no name matches. Default true. */
  singleFile?: boolean | undefined;
  /** The label reported when the upload cannot be placed. */
  label?: string | undefined;
}

/** One live form, the plan being written and the resume slot it maps to. */
export interface HostedFillContext {
  page: Page;
  plan: AdapterPlan;
  resumeField: AdapterField | null;
  scope: FormScope;
}

/** Everything one family's adapter needs beyond the shared hosted form. */
export interface HostedFormConfig {
  ats: Ats;
  /** The one live form selector the family owns. */
  formSelector: string;
  /** Turns a posting URL into the board's apply URL when the form lives on a separate path. */
  applyUrl?: ((url: string) => string | null) | undefined;
  /** How the board names its resume upload. */
  resume?: ResumeInputConfig | undefined;
  /** Upload the resume before the text fields (the default) or after them. */
  resumeOrder?: "first" | "last" | undefined;
  /** The board's confirmation signal. */
  confirmation: ConfirmationSignal;
  /**
   * Writes one answer with a family widget the shared filler cannot drive. Returns `null` when the shared
   * filler should handle the field, otherwise the result of the family's own write.
   */
  fillField?:
    | ((
        context: HostedFillContext,
        field: AdapterField,
        value: string,
      ) => Promise<boolean | null>)
    | undefined;
  /** The value a live widget really holds when the board normalises it (Lever's location autocomplete). */
  liveAnswer?:
    ((page: Page, field: AdapterField) => Promise<string | null>) | undefined;
}

const RESUME_LABEL = /resume|cv|curriculum/iu;

const isFileField = (field: AdapterField) => field.fieldType === "file";

const withoutMarker = (text: string) => norm(text.replaceAll("*", ""));

const failureFor = (field: AdapterField): AdapterFillFailure => ({
  fieldName: field.fieldName,
  fieldType: field.fieldType,
  label: field.label,
});

const isBlankAnswer = (field: AdapterField) =>
  field.answer === null || norm(field.answer) === "";

async function labelTexts(scope: FormScope) {
  return scope.root.evaluate((root) =>
    [...root.querySelectorAll("label")].map((label) => ({
      forId: label.getAttribute("for"),
      text: label.textContent.replaceAll(/\s+/gu, " ").trim(),
    })),
  );
}

/**
 * The control a label points at.
 *
 * @param scope The one verified form.
 * @param label The question text the board printed.
 * @returns The control id, or null when no label matches.
 */
export async function labelControlId(scope: FormScope, label: string) {
  const wanted = withoutMarker(label);
  const labels = await labelTexts(scope);

  const exact = labels.find((entry) => withoutMarker(entry.text) === wanted);

  const partial = labels.find((entry) =>
    withoutMarker(entry.text).includes(wanted),
  );

  return (exact ?? partial)?.forId ?? null;
}

/**
 * The control name a planned field maps to: its own name first, then the label the board printed.
 *
 * @param scope The one verified form.
 * @param field The planned field.
 * @returns The control id or name, or null when no control matches.
 */
export async function fieldIdFor(scope: FormScope, field: AdapterField) {
  if (field.fieldName !== null && field.fieldName !== "") {
    return field.fieldName;
  }

  return await labelControlId(scope, field.label);
}

/**
 * The file control the approved resume belongs to: the plan's own name first, then a resume-labelled control,
 * then the only upload on the form.
 *
 * @param plan The approved plan.
 * @param config The family's resume naming.
 * @returns The planned upload field, or null when the plan has none.
 */
export function resumeFieldOf(
  plan: AdapterPlan,
  config: ResumeInputConfig = {},
): AdapterField | null {
  const files = plan.fields.filter(isFileField);
  const wanted = config.fieldName ?? null;

  return (
    files.find(
      (field) =>
        field.fieldName !== null &&
        (field.fieldName === plan.resume?.fieldName ||
          field.fieldName === wanted),
    ) ??
    files.find((field) =>
      RESUME_LABEL.test(`${field.label} ${field.fieldName ?? ""}`),
    ) ??
    (files.length === 1 ? (files[0] ?? null) : null)
  );
}

async function fileInputFacts(scope: FormScope) {
  return scope.root.locator("input[type='file']").evaluateAll((elements) =>
    elements.map((element, index) => {
      const id = element.getAttribute("id") ?? "";
      const name = element.getAttribute("name") ?? "";
      const form = element.closest("form") ?? document;

      const forLabel =
        id === ""
          ? ""
          : ([...form.querySelectorAll("label[for]")].find(
              (label) => label.getAttribute("for") === id,
            )?.textContent ?? "");

      const label =
        [
          element.getAttribute("aria-label") ?? "",
          element.closest("label")?.textContent ?? "",
          forLabel,
        ]
          .map((text) => text.replaceAll(/\s+/gu, " ").trim())
          .find((text) => text !== "") ?? "";

      return { id, index, label, name };
    }),
  );
}

/**
 * The control name to hand `uploadFile`: the input's name, then its id.
 *
 * @param fact One file input's facts.
 * @returns The name or id, or null when the input has neither.
 */
function fileControlName(fact: { name: string; id: string }): string | null {
  if (fact.name !== "") {
    return fact.name;
  }

  if (fact.id === "") {
    return null;
  }

  return fact.id;
}

/**
 * The live resume input: the approved name, then a control whose name, id or label names the resume.
 *
 * @param scope The verified form.
 * @param plan The approved plan.
 * @param config The family's resume naming.
 * @returns The input's id or name, or null when the page is ambiguous.
 */
export async function resumeInputId(
  scope: FormScope,
  plan: AdapterPlan,
  config: ResumeInputConfig = {},
): Promise<string | null> {
  const inputs = scope.root.locator("input[type='file']");

  if ((await inputs.count()) === 0) {
    return null;
  }

  const facts = await fileInputFacts(scope);
  const wanted: string[] = [];

  if (plan.resume?.fieldName !== null && plan.resume?.fieldName !== undefined) {
    wanted.push(plan.resume.fieldName);
  }

  if (config.fieldName !== null && config.fieldName !== undefined) {
    wanted.push(config.fieldName);
  }

  for (const name of wanted) {
    const exact = facts.filter(
      (fact) => fact.name === name || fact.id === name,
    );

    const [only] = exact;

    if (only !== undefined && exact.length === 1) {
      return fileControlName(only);
    }
  }

  const pattern = config.pattern ?? RESUME_LABEL;

  const labelled = facts.filter((fact) =>
    pattern.test(`${fact.name} ${fact.id} ${fact.label}`),
  );

  const [onlyLabelled, ...otherLabelled] = labelled;

  if (onlyLabelled !== undefined && otherLabelled.length === 0) {
    return fileControlName(onlyLabelled);
  }

  const [only] = facts;

  if (config.singleFile !== false && only !== undefined && facts.length === 1) {
    return fileControlName(only);
  }

  return null;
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

const resumeFailure = (
  plan: AdapterPlan,
  resumeField: AdapterField | null,
): AdapterFillFailure =>
  resumeField === null
    ? {
        fieldName: plan.resume?.fieldName ?? null,
        fieldType: "file",
        label: "Resume",
      }
    : failureFor(resumeField);

async function uploadResume(
  context: HostedFillContext,
  config: HostedFormConfig,
): Promise<boolean> {
  const { plan } = context;

  if (plan.resume === null) {
    return true;
  }

  const id = await resumeInputId(context.scope, plan, config.resume);

  if (id === null) {
    return false;
  }

  return await uploadFile(context.scope, id, {
    bytes: plan.resume.bytes,
    mimeType: "application/pdf",
    name: plan.resume.filename,
  });
}

/**
 * Opens the family's form and writes every approved answer, with human typing and pauses (§10.2).
 *
 * @param page The page the driver opened.
 * @param plan The approved answers, options and resume.
 * @param config The family's form contract.
 * @returns What was filled, skipped and refused.
 */
export async function fillHostedForm(
  page: Page,
  plan: AdapterPlan,
  config: HostedFormConfig,
): Promise<AdapterFillReport> {
  const target = config.applyUrl?.(plan.url) ?? plan.url;

  if (target !== page.url()) {
    await page.goto(target, { waitUntil: "domcontentloaded" });
  }

  const scope = await openApplyForm(page, config.formSelector);

  if (scope === null) {
    return { failures: [], filled: 0, formFound: false, skipped: 0 };
  }

  const failures: AdapterFillFailure[] = [];
  const resumeField = resumeFieldOf(plan, config.resume);
  const context: HostedFillContext = { page, plan, resumeField, scope };
  let filled = 0;
  let skipped = 0;

  if (config.resumeOrder !== "last" && !(await uploadResume(context, config))) {
    failures.push(resumeFailure(plan, resumeField));
  } else if (config.resumeOrder !== "last" && plan.resume !== null) {
    filled += 1;
  }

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
        const id = await fieldIdFor(scope, field);

        const handled =
          id === null
            ? null
            : ((await config.fillField?.(context, field, field.answer ?? "")) ??
              null);

        let written =
          handled ??
          (id !== null && (await fillField(scope, id, field.answer ?? "")));

        if (!written) {
          const byLabel = await labelControlId(scope, field.label);

          if (byLabel !== null && byLabel !== id) {
            written = await fillField(scope, byLabel, field.answer ?? "");
          }
        }

        if (written) {
          filled += 1;
        } else {
          failures.push(failureFor(field));
        }

        await naturalPause(page);
      }
    }

    await fillAt(index + 1);
  };

  await fillAt(0);

  if (config.resumeOrder === "last") {
    const uploaded = await uploadResume(context, config);

    if (uploaded) {
      filled += 1;
    } else {
      failures.push(resumeFailure(plan, resumeField));
    }
  }

  return { failures, filled, formFound: true, skipped };
}

/**
 * Re-reads every filled control and differs it against the approved plan (§10.4), and reports a visible
 * captcha (§10.5).
 *
 * @param page The page the fill ran on.
 * @param plan The approved answers, options and resume.
 * @param config The family's form contract.
 * @returns The verdict plus the captcha signal; Submit is allowed only for `ok` with no captcha.
 */
export async function verifyHostedForm(
  page: Page,
  plan: AdapterPlan,
  config: HostedFormConfig,
): Promise<AdapterVerification> {
  const captcha = await detectCaptcha(page);
  const resumeField = resumeFieldOf(plan, config.resume);

  const expectations = await Promise.all(
    plan.fields.map(async (field) => {
      const expectation = toExpectation(plan, field, resumeField);

      const live =
        config.liveAnswer === undefined
          ? null
          : await config.liveAnswer(page, field);

      return live === null ? expectation : { ...expectation, answer: live };
    }),
  );

  if (plan.resume !== null && !plan.fields.some(isFileField)) {
    expectations.push({
      answer: null,
      fieldName: plan.resume.fieldName ?? config.resume?.fieldName ?? "resume",
      fieldType: "file",
      file: { name: plan.resume.filename, size: plan.resume.bytes.byteLength },
      label: config.resume?.label ?? "Resume",
      options: [],
      required: true,
    });
  }

  const verdict = await preflightForm(page, expectations, config.formSelector);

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
 * Recognises the family's confirmation signal after a submit (§10.2).
 *
 * @param page The page after the submit click.
 * @param jobUrl The posting URL the form belongs to.
 * @param config The family's form contract.
 * @returns True when the board confirmed the application.
 */
export async function readHostedConfirmation(
  page: Page,
  jobUrl: string,
  config: HostedFormConfig,
): Promise<boolean> {
  const suffix = config.confirmation.path ?? null;

  const path =
    suffix === null
      ? null
      : `${new URL(jobUrl).pathname.replace(/\/+$/u, "")}${suffix}`;

  return await waitForConfirmation(page, {
    formSelector: config.confirmation.formSelector,
    path,
    sources: config.confirmation.sources,
  });
}

/**
 * Builds one family's adapter from the shared hosted form.
 *
 * @param config What the family adds to the shared read/fill/verify/confirm flow.
 * @returns The registered adapter.
 */
export function createHostedAdapter(config: HostedFormConfig): AtsAdapter {
  return {
    ats: config.ats,
    captcha: detectCaptcha,
    confirmation: async (page, jobUrl) =>
      await readHostedConfirmation(page, jobUrl, config),
    fill: async (page, plan) => await fillHostedForm(page, plan, config),
    formSelector: config.formSelector,
    verify: async (page, plan) => await verifyHostedForm(page, plan, config),
  };
}
