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
import type {
  FormScope,
  LiveFormExpectation,
} from "../greenhouse/forms/engine.ts";

import { naturalPause } from "../../browser/humanize.ts";
import { openApplyForm } from "../greenhouse/apply-link.ts";
import { detectCaptcha } from "../greenhouse/captcha.ts";
import {
  CONFIRMATION_SOURCES,
  CONFIRMATION_WAIT_MS,
  controlById,
  fillField,
  norm,
  preflightForm,
  sameAddressQuestion,
  uploadFile,
} from "../greenhouse/forms/engine.ts";
import { readPersonGate } from "./person-gate.ts";
import type { PersonGateRule } from "./person-gate.ts";

/**
 * The deterministic hosted-form adapter every family outside bundle A's own flow shares (`docs/SPEC.md`
 * §10.2–§10.5).
 *
 * Ported from Overture `0f52307d:src/server/dispatch/ats/browser-form.ts` and the per-board modules that only
 * supplied a selector, trimmed to what happens before Submit. One adapter per board: it opens the board's one live
 * form, writes only the approved answers with human timing, uploads the approved resume, re-reads every control for
 * the pre-submit diff, reports a captcha, and recognises the board's own confirmation. Submitting stays P9's
 * executor, so this module never clicks a board's Submit control.
 *
 * Every family supplies only what differs: its form selector, its apply URL, how it names the resume slot, its
 * confirmation signal, and any widget the shared filler cannot drive.
 */

/** The resume slot a family's form uses. */
export interface ResumeInputConfig {
  /** The control name the board gives its resume upload. */
  fieldName?: string | null | undefined;
  /** Names and labels that identify a resume control when the plan does not know its name. */
  pattern?: RegExp | undefined;
  /** Accept the only file input on the form when no name matches. Default true. */
  singleFile?: boolean | undefined;
  /** The hidden input a board places after its resume upload, for forms whose file inputs are unnamed. */
  hiddenAfter?: string | undefined;
  /** The label reported when the upload cannot be placed. */
  label?: string | undefined;
}

/** One live form, the plan being written and the resume slot it maps to. */
export interface PortalFillContext {
  page: Page;
  plan: AdapterPlan;
  resumeField: AdapterField | null;
  scope: FormScope;
}

/** What one board declares about its form. */
export interface PortalAdapterConfig {
  ats: Ats;
  /** The one live form selector the board owns; a second match fails closed. */
  formSelector: string;
  /** A gate only the person can pass, checked before the form is opened (§6, §8 step 2). */
  personGate?: PersonGateRule | undefined;
  /** The board's own confirmation copy, added to the shared English list. */
  confirmationSources?: readonly string[] | undefined;
  /** A path suffix on the posting URL that alone confirms the application (Lever's `/thanks`). */
  confirmationPath?: string | null | undefined;
  /** The board's own posting-to-apply URL rule, when it serves the form on a separate route. */
  applyUrl?: ((url: string) => string | null) | undefined;
  /** Runs after navigation and before the form opens, e.g. to accept a consent gate. Returns false to refuse. */
  prepare?: (
    page: Page,
  ) => Promise<boolean | undefined> | Promise<void> | boolean;
  /** How the board names its resume upload. */
  resume?: ResumeInputConfig | undefined;
  /** Upload the resume before the text fields (the default) or after them. */
  resumeOrder?: "first" | "last" | undefined;
  /** The page-level resume input for boards that portal it outside the form (Jobvite). */
  pageResumeSelector?: string | undefined;
  /** The resume input inside the form for boards whose uploads carry no name or id (Rippling, Gem). */
  resumeLocator?: string | undefined;
  /** Copy the board shows when the employer has closed the posting; a fill never starts on that page. */
  closed?: RegExp | undefined;
  /**
   * Writes one answer with a family widget the shared filler cannot drive. Returns `null` when the shared
   * filler should handle the field, otherwise the result of the family's own write.
   */
  fillField?:
    | ((
        context: PortalFillContext,
        field: AdapterField,
        value: string,
      ) => Promise<boolean | null>)
    | undefined;
  /** The value a live widget really holds when the board normalises it (Lever's location autocomplete). */
  liveAnswer?:
    ((page: Page, field: AdapterField) => Promise<string | null>) | undefined;
  /**
   * True when the page visibly shows the attached resume after its upload control is replaced (Softgarden shows
   * the file name in a preview). The resume diff then accepts the displayed file instead of a hidden input.
   */
  resumeShown?:
    ((page: Page, filename: string) => Promise<boolean>) | undefined;
}

const RESUME_LABEL = /resume|cv|curriculum/iu;

const isFileField = (field: AdapterField) => field.fieldType === "file";

const isBlankAnswer = (field: AdapterField) =>
  field.answer === null || norm(field.answer) === "";

/**
 * Leaves a question the plan never answered empty (`§2` rule 2, §10.4): a board's own default is not the
 * person's answer, so a checkbox it pre-checked is unchecked and a select it pre-selected is reset to blank. A
 * question with no true fact stays empty and goes to the person, never to something near enough.
 *
 * @param context The live form.
 * @param field The planned field, with no approved answer.
 */
async function leaveEmpty(context: PortalFillContext, field: AdapterField) {
  const name = field.fieldName ?? "";

  if (name === "") {
    return;
  }

  const control = controlById(context.scope, name);

  if ((await control.count()) === 0) {
    return;
  }

  if (field.fieldType === "checkbox") {
    const state = await control
      .evaluate((element) =>
        element instanceof HTMLInputElement
          ? { checked: element.checked, disabled: element.disabled }
          : null,
      )
      .catch(() => null);

    if (state === null || !state.checked || state.disabled) {
      return;
    }

    try {
      await control.setChecked(false);
    } catch {
      await control
        .evaluate((element) => {
          if (element instanceof HTMLInputElement && element.checked) {
            element.click();
          }
        })
        .catch(() => undefined);
    }

    return;
  }

  if (field.fieldType !== "select") {
    return;
  }

  const cleared = await control
    .evaluate((element) => {
      if (!(element instanceof HTMLSelectElement)) {
        return false;
      }

      const blank = [...element.options].find((option) => option.value === "");

      if (blank === undefined) {
        return false;
      }

      element.value = "";
      element.dispatchEvent(new Event("input", { bubbles: true }));
      element.dispatchEvent(new Event("change", { bubbles: true }));

      return element.value === "";
    })
    .catch(() => false);

  if (cleared) {
    return;
  }

  // A select widget keeps a clear control beside its search input.
  const clicked = await control
    .evaluate((element) => {
      let node: Element | null = element.parentElement;

      for (let depth = 0; depth < 4 && node !== null; depth += 1) {
        const clear = node.querySelector(
          "[aria-label='delete'], [aria-label='clear' i], .Select-clear, [class*='clear-indicator']",
        );

        if (clear instanceof HTMLElement) {
          for (const type of ["pointerdown", "mousedown", "mouseup", "click"]) {
            clear.dispatchEvent(
              new MouseEvent(type, { bubbles: true, cancelable: true }),
            );
          }

          return true;
        }

        node = node.parentElement;
      }

      return false;
    })
    .catch(() => false);

  if (clicked) {
    await context.page.waitForTimeout(150);
  }
}

const failureFor = (field: AdapterField): AdapterFillFailure => ({
  fieldName: field.fieldName,
  fieldType: field.fieldType,
  label: field.label,
});

const withoutMarker = (text: string) => norm(text.replaceAll("*", ""));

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
 * @param claimed The control ids other planned questions already own.
 * @returns The control id, or null when no label matches.
 */
export async function labelControlId(
  scope: FormScope,
  label: string,
  claimed: ReadonlySet<string> = new Set(),
) {
  const wanted = withoutMarker(label);

  // A control another planned question already owns is never the answer to this one: the form repeats "City"
  // in the contact, employer and school blocks.
  const labels = (await labelTexts(scope)).filter(
    (entry) => entry.forId !== null && !claimed.has(entry.forId),
  );

  const exact = labels.find((entry) => withoutMarker(entry.text) === wanted);

  const partial = labels.find((entry) =>
    withoutMarker(entry.text).includes(wanted),
  );

  // A country change re-keys the address question (City to Locality, Zip to Postal code); the answer still fits.
  const renamed = labels.find((entry) =>
    sameAddressQuestion(withoutMarker(entry.text), wanted),
  );

  return (exact ?? partial ?? renamed)?.forId ?? null;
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

      // Boards such as BambooHR leave their file inputs unnamed and put the control's name on the hidden
      // input that follows it (`resumeFileId`, `coverLetterFileId`), so that is the only way to tell the slots
      // apart. The nearest following hidden input is the one this upload belongs to.
      const controls = [...form.querySelectorAll("input")];
      const position = Array.prototype.indexOf.call(controls, element);

      const hiddenAfter =
        controls
          .slice(position + 1)
          .find(
            (candidate) =>
              candidate instanceof HTMLInputElement &&
              candidate.type === "hidden" &&
              candidate.name !== "",
          )
          ?.getAttribute("name") ?? "";

      return { hiddenAfter, id, index, label, name };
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

  return fact.id === "" ? null : fact.id;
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

  // A Dropzone-style uploader creates its input after the form is visible, so give it a moment before deciding
  // the form has no resume slot.
  if ((await inputs.count()) === 0) {
    await inputs
      .first()
      .waitFor({ state: "attached", timeout: 5000 })
      .catch(() => undefined);
  }

  if ((await inputs.count()) === 0) {
    return null;
  }

  const facts = await fileInputFacts(scope);
  const wanted: string[] = [];

  const usable = async (fact: (typeof facts)[number]) => {
    const named = fileControlName(fact);

    if (named !== null) {
      return named;
    }

    // An unnamed upload still needs a handle for `uploadFile`; giving the input an id does not change what the
    // board posts (the form reads the file and fills its own hidden field).
    const id = `overture-resume-${String(fact.index)}`;

    await scope.root
      .locator("input[type='file']")
      .nth(fact.index)
      .evaluate((element, value) => {
        element.id = value;
      }, id);

    return id;
  };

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
      return usable(only);
    }
  }

  if (config.hiddenAfter !== undefined) {
    const hinted = facts.filter(
      (fact) => fact.hiddenAfter === config.hiddenAfter,
    );

    const [onlyHinted] = hinted;

    if (onlyHinted !== undefined && hinted.length === 1) {
      return usable(onlyHinted);
    }
  }

  const pattern = config.pattern ?? RESUME_LABEL;

  const labelled = facts.filter((fact) =>
    pattern.test(`${fact.name} ${fact.id} ${fact.label}`),
  );

  const [onlyLabelled, ...otherLabelled] = labelled;

  if (onlyLabelled !== undefined && otherLabelled.length === 0) {
    return usable(onlyLabelled);
  }

  const [only] = facts;

  if (config.singleFile !== false && only !== undefined && facts.length === 1) {
    return usable(only);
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

async function pageSays(page: Page, pattern: RegExp) {
  const text = await page
    .locator("body")
    .textContent()
    .catch(() => null);

  return pattern.test(text ?? "");
}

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

  if (target !== page.url()) {
    await page.goto(target, { waitUntil: "domcontentloaded" });
  }

  if (config.closed !== undefined && (await pageSays(page, config.closed))) {
    return false;
  }

  return (await config.prepare?.(page)) !== false;
}

/**
 * Uploads the approved resume: the page-level control a board portals outside the form when it declares one,
 * otherwise the one file input the plan's resume belongs to.
 *
 * @param context The live form, the plan and the resume slot it maps to.
 * @param config The board's form contract.
 * @returns True when the file landed in a control.
 */
async function uploadResume(
  context: PortalFillContext,
  config: PortalAdapterConfig,
): Promise<boolean> {
  const { plan } = context;

  if (plan.resume === null) {
    return true;
  }

  if (config.resumeLocator !== undefined) {
    const input = context.scope.root.locator(config.resumeLocator).first();

    if ((await input.count()) > 0) {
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
  }

  if (config.pageResumeSelector !== undefined) {
    const input = context.page.locator(config.pageResumeSelector).first();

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
 * Writes one planned answer, matching the control by name first and its printed label second, and giving the
 * family's own widget the first chance when it declares one.
 *
 * @param context The live form and the plan being written.
 * @param field The approved field.
 * @param config The board's form contract.
 * @returns True when the live control took the answer.
 */
async function writeAnswer(
  context: PortalFillContext,
  field: AdapterField,
  config: PortalAdapterConfig,
) {
  const { scope } = context;

  // A family widget gets the field before the shared lookup: some boards hide the real control behind a styled
  // label, so a name/id lookup can fail while the family still knows how to write it.
  const handled =
    (await config.fillField?.(context, field, field.answer ?? "")) ?? null;

  const id = await fieldIdFor(scope, field);

  let written =
    handled ??
    (id !== null && (await fillField(scope, id, field.answer ?? "")));

  if (!written) {
    // The label names the control only when the plan's own name is not on the form at all. A control that is
    // there but would not take the answer fails closed; guessing another field with the same label could write
    // the contact city into the employer's address.
    const named = id === null ? null : controlById(scope, id);

    if (named === null || (await named.count()) === 0) {
      const claimed = new Set(
        context.plan.fields.flatMap((planned) =>
          planned.fieldName === null || planned.fieldName === ""
            ? []
            : [planned.fieldName],
        ),
      );

      const byLabel = await labelControlId(scope, field.label, claimed);

      if (byLabel !== null && byLabel !== id) {
        written = await fillField(scope, byLabel, field.answer ?? "");
      }
    }
  }

  return written;
}

/**
 * Opens the board's form and writes every approved answer, with human typing and pauses (`§10.2`).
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

  if (config.personGate !== undefined) {
    const gate = await readPersonGate(page, config.personGate);

    if (gate !== null) {
      return { failures: [], filled: 0, formFound: false, gate, skipped: 0 };
    }
  }

  const scope = await openApplyForm(page, config.formSelector);

  if (scope === null) {
    return { failures: [], filled: 0, formFound: false, skipped: 0 };
  }

  const failures: AdapterFillFailure[] = [];
  const resumeField = resumeFieldOf(plan, config.resume);
  const context: PortalFillContext = { page, plan, resumeField, scope };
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
        await leaveEmpty(context, field);

        if (field.required) {
          failures.push(failureFor(field));
        } else {
          skipped += 1;
        }
      } else if (await writeAnswer(context, field, config)) {
        filled += 1;
        await naturalPause(page);
      } else {
        failures.push(failureFor(field));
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
 * Reads a page-level resume input's landed file, for boards that portal it outside the form.
 *
 * @param page The page the fill ran on.
 * @param selector The page-level upload selector.
 * @returns The file name and size the control holds, or null when it is empty.
 */
async function pageFileOf(page: Page, selector: string) {
  return await page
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

  const live = await pageFileOf(page, selector);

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
  const resumeField = resumeFieldOf(plan, config.resume);

  const expectations = await Promise.all(
    plan.fields
      .filter(
        (field) =>
          !(config.pageResumeSelector !== undefined && isFileField(field)),
      )
      .map(async (field) => {
        const expectation = toExpectation(plan, field, resumeField);

        const live =
          config.liveAnswer === undefined
            ? null
            : await config.liveAnswer(page, field);

        if (live !== null) {
          expectation.answer = live;
        }

        return expectation;
      }),
  );

  if (
    plan.resume !== null &&
    !plan.fields.some(isFileField) &&
    config.pageResumeSelector === undefined
  ) {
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

  // A board that replaces its upload control with a preview shows the attached file by name instead of leaving a
  // file input to re-read. When the page visibly carries the approved resume, the missing input is not a change.
  const resumeShown =
    config.resumeShown !== undefined &&
    plan.resume !== null &&
    (await config.resumeShown(page, plan.resume.filename).catch(() => false));

  const resumeName =
    resumeField?.fieldName ??
    plan.resume?.fieldName ??
    config.resume?.fieldName ??
    null;

  const remaining =
    resumeShown && plan.resume !== null
      ? problems.filter(
          (problem) =>
            !(
              problem.fieldType === "file" &&
              (problem.fieldName === resumeName ||
                problem.fieldName === "resume" ||
                problem.fieldName === config.pageResumeSelector)
            ),
        )
      : problems;

  let outcome: AdapterVerification["outcome"] = verdict.outcome;

  if (remaining.length === 0) {
    outcome = "ok";
  } else if (verdict.outcome === "ok") {
    outcome = "form_changed";
  }

  return { captcha, outcome, problems: remaining };
}

/**
 * Recognises the board's confirmation after a submit (`§10.2`): its own thank-you copy seen once the form is gone,
 * or the posting moved to the board's confirmation path (Lever's `/thanks`). A page that still shows the form has
 * not confirmed, whatever text it also carries.
 *
 * @param page The page after the submit click.
 * @param jobUrl The posting URL the form belongs to.
 * @param config The board's form contract.
 * @returns True when the board confirmed the application.
 */
export async function readPortalConfirmation(
  page: Page,
  jobUrl: string,
  config: PortalAdapterConfig,
) {
  const suffix = config.confirmationPath ?? null;

  const path =
    suffix === null
      ? null
      : `${new URL(jobUrl).pathname.replace(/\/+$/u, "")}${suffix}`;

  const sources = [
    ...CONFIRMATION_SOURCES,
    ...(config.confirmationSources ?? []),
  ];

  try {
    await page.waitForFunction(
      (input: {
        path: string | null;
        sources: readonly string[];
        selector: string;
      }) =>
        (input.path !== null &&
          globalThis.location.pathname.endsWith(input.path)) ||
        (document.querySelector(input.selector) === null &&
          input.sources.some((source) =>
            new RegExp(source, "iu").test(document.body.textContent),
          )),
      { path, selector: config.formSelector, sources },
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
  const gateRule = config.personGate;

  return {
    ats: config.ats,
    captcha: detectCaptcha,
    confirmation: async (page, jobUrl) =>
      await readPortalConfirmation(page, jobUrl, config),
    fill: async (page, plan) => await fillPortalForm(page, plan, config),
    formSelector: config.formSelector,
    personGate:
      gateRule === undefined
        ? undefined
        : async (page) => await readPersonGate(page, gateRule),
    verify: async (page, plan) => await verifyPortalForm(page, plan, config),
  };
}
