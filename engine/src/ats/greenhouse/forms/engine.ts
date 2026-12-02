import type { ElementHandle, Locator, Page } from "playwright-core";

import type { QuestionFieldType } from "./types.ts";

import {
  isTemplateLeftover,
  mapQuestionByRules,
} from "../../../prep/question-rules.ts";
import {
  clickComboboxOption,
  fillControlledField,
  openComboboxPortal,
  typeComboboxQuery,
} from "./widgets.ts";

export const FORM_APPEAR_MS = 15_000;
export const CONFIRMATION_WAIT_MS = 10_000;

const COMBOBOX_MENU_MS = 5000;
const COMBOBOX_REVEAL_MS = 1000;

const DOM_STABILITY_TIMEOUT_MS = 3000;
const DOM_STABILITY_QUIET_MS = 150;

const FILLABLE_INPUT_TYPES = new Set([
  "text",
  "email",
  "tel",
  "number",
  "date",
  "url",
]);

export const CONFIRMATION_SOURCES = [
  String.raw`thanks? for (?:applying|your application|your interest|your submission)`,
  String.raw`thank you for applying`,
  String.raw`application (?:has been |was )?(?:successfully )?(?:submitted|received|sent)`,
  String.raw`we(?:['’]?ve| have) received your application`,
  String.raw`your application (?:is|has been) (?:in|received|submitted)`,
];

const CONFIRMATION_URL_PATH = "/confirmation";

const cssValue = (raw: string) => raw.replaceAll(/["\\]/gu, String.raw`\$&`);

export const norm = (raw: string) =>
  raw.replaceAll(/\s+/gu, " ").trim().toLowerCase();

const firstSegmentOf = (wanted: string) => (wanted.split(",")[0] ?? "").trim();

const cityOf = (text: string) => (text.split(",")[0] ?? "").trim();

const tokensOf = (text: string) =>
  text.split(/[\s,]+/u).filter((token) => token !== "");

const samePlaceToken = (wanted: string, offered: string) =>
  wanted === offered ||
  (wanted.length >= 2 && offered.startsWith(wanted)) ||
  (offered.length >= 2 && wanted.startsWith(offered));

function matchedIndex(texts: string[], target: string) {
  const exact = texts.indexOf(target);

  if (exact !== -1) {
    return exact;
  }

  for (const [index, text] of texts.entries()) {
    if (
      text.startsWith(target) ||
      target.startsWith(text) ||
      text.includes(target)
    ) {
      return index;
    }
  }

  return -1;
}

function autocompleteIndex(texts: string[], wanted: string) {
  const target = norm(wanted);
  const exact = texts.indexOf(target);

  if (exact !== -1) {
    return exact;
  }

  const city = cityOf(target);

  if (city === "") {
    return -1;
  }

  const regionTokens = tokensOf(target.slice(city.length));

  const candidates = texts.flatMap((text, index) =>
    cityOf(text) === city ? [{ index, text }] : [],
  );

  const withRegion = candidates.find((entry) =>
    tokensOf(entry.text.slice(cityOf(entry.text).length)).some((token) =>
      regionTokens.some((region) => samePlaceToken(region, token)),
    ),
  );

  return withRegion === undefined
    ? (candidates[0]?.index ?? -1)
    : withRegion.index;
}

interface ComboboxOption {
  label: string;
  value: string;
}

async function comboboxList(page: Page, field: Locator) {
  const listboxId = await field.getAttribute("aria-controls");

  if (listboxId !== null && listboxId !== "") {
    return page.locator(`[id="${cssValue(listboxId)}"] [role='option']`);
  }

  const visible = page.locator("[role='listbox']:visible").first();

  if ((await visible.count()) > 0) {
    return visible.locator("[role='option']");
  }

  return page.locator("[role='option']:visible");
}

async function renderedOptionCount(page: Page, field: Locator) {
  const listboxId = await field.getAttribute("aria-controls");

  if (listboxId === null || listboxId === "") {
    return 0;
  }

  return page.locator(`[id="${cssValue(listboxId)}"] [role='option']`).count();
}

async function optionEntries(list: Locator) {
  try {
    await list.first().waitFor({ state: "visible", timeout: COMBOBOX_MENU_MS });
  } catch {
    return [];
  }

  return list.evaluateAll((elements) =>
    elements.map((element) => {
      const raw =
        element instanceof HTMLElement ? (element.dataset.value ?? "") : "";

      return {
        label: element.textContent.replaceAll(/\s+/gu, " ").trim(),
        value: raw === "" ? element.getAttribute("value") || "" : raw,
      };
    }),
  );
}

async function chosenComboboxValue(field: Locator) {
  return field.evaluate((element) => {
    // react-select and Paylocity's input-select keep the chosen label in their own node, never in the input.
    let ancestor = element.parentElement;

    for (let depth = 0; depth < 4 && ancestor !== null; depth += 1) {
      const shown = ancestor.querySelector(
        ".select__single-value, .Select-value-label, [class*='single-value']",
      );

      const text = (shown?.textContent ?? "").replaceAll(/\s+/gu, " ").trim();

      if (text !== "") {
        return text;
      }

      ancestor = ancestor.parentElement;
    }

    if (element instanceof HTMLInputElement && element.value.trim() !== "") {
      return element.value;
    }

    const id = element.getAttribute("id") ?? "";

    const fieldset = element.closest("form") ?? element.ownerDocument;

    const hidden = [...fieldset.querySelectorAll("input[type='hidden']")].find(
      (candidate) => id !== "" && candidate.getAttribute("name") === id,
    );

    return hidden instanceof HTMLInputElement ? hidden.value : "";
  });
}

async function verifyComboboxChoice(
  field: Locator,
  option: ComboboxOption | undefined,
) {
  if (option === undefined) {
    await field.press("Escape");

    return false;
  }

  const chosen = await chosenComboboxValue(field);
  const target = norm(option.label);

  const shown =
    norm(chosen) !== "" &&
    (norm(chosen) === target ||
      target.startsWith(norm(chosen)) ||
      norm(chosen).includes(target));

  if (shown || (option.value !== "" && chosen === option.value)) {
    // The option click already closed the menu. Escape clears a react-select's value, so only reset a
    // choice that did not stick.
    return true;
  }

  await field.press("Escape");

  return false;
}

async function chooseFromCombobox(page: Page, field: Locator, wanted: string) {
  await openComboboxPortal(page, field);

  const list = await comboboxList(page, field);

  const expanded = await field.getAttribute("aria-expanded");

  const opened = expanded === "false" ? [] : await optionEntries(list);

  if (opened.length > 0) {
    const index = matchedIndex(
      opened.map((entry) => norm(entry.label)),
      norm(wanted),
    );

    if (index >= 0) {
      await list.nth(index).click();

      return verifyComboboxChoice(field, opened[index]);
    }
  }

  const query = firstSegmentOf(wanted);

  if (norm(query) === "") {
    if (opened.length > 0) {
      await field.press("Escape");
    }

    return false;
  }

  const typedOptions = await typeComboboxQuery(page, field, query);

  if (!typedOptions) {
    await field.press("Escape");

    return false;
  }

  // Re-query after typing: the menu replaces its nodes, and the list from before the search may be a
  // different element (a selected `role="option"` label) that would click the wrong entry.
  const searchedList = await comboboxList(page, field);
  const searched = await optionEntries(searchedList);

  if (searched.length === 0) {
    return false;
  }

  const index = autocompleteIndex(
    searched.map((entry) => norm(entry.label)),
    wanted,
  );

  if (index >= 0) {
    await searchedList.nth(index).click();

    return verifyComboboxChoice(field, searched[index]);
  }

  const typed = norm(query);
  const singleSegment = norm(wanted) === typed;

  const cityOffered = searched.some(
    (entry) => cityOf(norm(entry.label)) === typed,
  );

  if (singleSegment && !cityOffered) {
    const fallback = matchedIndex(
      searched.map((entry) => norm(entry.label)),
      typed,
    );

    if (fallback >= 0) {
      await searchedList.nth(fallback).click();

      return verifyComboboxChoice(field, searched[fallback]);
    }
  }

  await field.press("Escape");

  return false;
}

async function selectMatchingOption(field: Locator, wanted: string) {
  const raw = await field.locator("option").evaluateAll((elements) =>
    elements.map((element) => ({
      label: element.textContent,
      value: element.getAttribute("value"),
    })),
  );

  const target = norm(wanted);
  const texts = raw.map((option) => norm(option.label));
  const index = matchedIndex(texts, target);

  const value = index === -1 ? undefined : raw[index]?.value;

  if (value === undefined || value === null) {
    return false;
  }

  await field.selectOption(value);

  return true;
}

async function checkboxGroup(root: Locator, id: string) {
  const fieldset = root
    .locator(
      `fieldset[id="${cssValue(id)}"], [role='group'][id="${cssValue(id)}"]`,
    )
    .first();

  if ((await fieldset.count()) > 0) {
    const boxes = fieldset.locator("input[type='checkbox']");

    if ((await boxes.count()) > 0) {
      return boxes;
    }
  }

  const boxes = root.locator(
    `input[type='checkbox'][name="${cssValue(id)}"], input[type='checkbox'][id="${cssValue(id)}"]`,
  );

  return (await boxes.count()) > 1 ? boxes : null;
}

async function fillCheckboxGroup(boxes: Locator, wanted: string) {
  const labels = await boxes.evaluateAll((elements) =>
    elements.map((element) => {
      const wrapping = element.closest("label");

      if (wrapping !== null) {
        return wrapping.textContent.replaceAll(/\s+/gu, " ").trim();
      }

      const id = element.getAttribute("id") ?? "";

      if (id !== "") {
        const label = [...document.querySelectorAll("label[for]")].find(
          (candidate) => candidate.getAttribute("for") === id,
        );

        if (label !== undefined) {
          return label.textContent.replaceAll(/\s+/gu, " ").trim();
        }
      }

      return (
        element.getAttribute("aria-label") ??
        element.getAttribute("value") ??
        ""
      );
    }),
  );

  const wantedParts = wanted
    .split(", ")
    .map((part) => norm(part))
    .filter((part) => part !== "");

  const matched = wantedParts.map((part) =>
    matchedIndex(
      labels.map((label) => norm(label)),
      part,
    ),
  );

  const chosen = new Set(matched.filter((index) => index >= 0));

  const setFrom = async (index: number) => {
    if (index >= labels.length) {
      return;
    }

    await boxes.nth(index).setChecked(chosen.has(index));
    await setFrom(index + 1);
  };

  await setFrom(0);

  return wantedParts.length > 0 && matched.every((index) => index >= 0);
}

export interface FormScope {
  page: Page;
  root: Locator;
}

const isFormScope = (target: Page | FormScope): target is FormScope =>
  "root" in target;

/**
 * Resolves exactly one visible live form root. A page with no matching form, or with more than one
 * match, gets `null`: every fill, preflight read and submit click then fails closed instead of
 * touching a field or form the plan never approved.
 *
 * @param page The page that holds the form.
 * @param selector The one application form selector the ATS owns.
 * @param timeout How long to wait for the first form to become visible.
 * @returns The verified root, or `null` when it is missing or ambiguous.
 */
export async function openForm(
  page: Page,
  selector: string,
  timeout = FORM_APPEAR_MS,
) {
  const matches = page.locator(selector);

  try {
    await matches.first().waitFor({ state: "visible", timeout });
  } catch {
    return null;
  }

  if ((await matches.count()) !== 1) {
    return null;
  }

  return { page, root: matches.first() };
}

interface StabilityState {
  last: number;
  observer: MutationObserver | null;
}

/**
 * Waits, for a bounded time, until the verified form's DOM stops changing.
 * An upload can trigger an ATS's own resume parser, a combobox can reveal a new
 * control, and a React rerender can replace the whole subtree; the preflight
 * must read the form after those settle, never mid-update. Nothing leaves the
 * page: a MutationObserver in the page records the last change, and the wait
 * ends after a short quiet window or at the timeout, whichever comes first.
 *
 * @param scope The one verified live form.
 * @param timeout The upper bound, in milliseconds.
 * @returns `true` when the form went quiet, `false` when the timeout won.
 */
export async function waitForStableForm(
  scope: FormScope,
  timeout = DOM_STABILITY_TIMEOUT_MS,
) {
  try {
    const root = await scope.root.elementHandle();

    const state = await scope.page.evaluateHandle((element) => {
      const monitor: StabilityState = {
        last: performance.now(),
        observer: null,
      };

      monitor.observer = new MutationObserver(() => {
        monitor.last = performance.now();
      });

      monitor.observer.observe(element, {
        attributes: true,
        characterData: true,
        childList: true,
        subtree: true,
      });

      return monitor;
    }, root);

    try {
      await scope.page.waitForFunction(
        ({
          monitor,
          quietMs,
        }: {
          monitor: { last: number };
          quietMs: number;
        }) => performance.now() - monitor.last >= quietMs,
        { monitor: state, quietMs: DOM_STABILITY_QUIET_MS },
        { polling: 25, timeout },
      );

      return true;
    } finally {
      await state
        .evaluate((monitor: StabilityState) => monitor.observer?.disconnect())
        .catch(() => undefined);
      await state.dispose().catch(() => undefined);
      await root.dispose().catch(() => undefined);
    }
  } catch {
    return false;
  }
}

export const fieldById = (scope: FormScope, id: string) =>
  scope.root
    .locator(`[id="${cssValue(id)}"], [name="${cssValue(id)}"]`)
    .first();

/**
 * The real form control for a field name. Custom elements can carry the same
 * `name` (Zoho Recruit's `crux-text-component` wraps its input), so filling
 * looks for the input/select/textarea before falling back to the host.
 *
 * @param scope The verified form.
 * @param id The field name or id.
 * @returns The first matching form control, or an empty locator.
 */
export const controlById = (scope: FormScope, id: string) =>
  scope.root
    .locator(
      `input[id="${cssValue(id)}"]:not([type="hidden"]), input[name="${cssValue(id)}"]:not([type="hidden"]), select[id="${cssValue(id)}"], select[name="${cssValue(id)}"], textarea[id="${cssValue(id)}"], textarea[name="${cssValue(id)}"], [name="${cssValue(id)}"] input, [name="${cssValue(id)}"] select, [name="${cssValue(id)}"] textarea, [id="${cssValue(id)}"] input, [id="${cssValue(id)}"] select, [id="${cssValue(id)}"] textarea`,
    )
    .first();

export interface LiveFormExpectation {
  fieldName: string | null;
  label: string;
  fieldType: QuestionFieldType;
  required: boolean;
  answer: string | null;
  options: readonly string[];
  file: { name: string; size: number } | null;
}

export type LiveFormProblemKind =
  | "answer_missing"
  | "field_missing"
  | "value_mismatch"
  | "option_missing"
  | "option_not_selected"
  | "checkbox_mismatch"
  | "file_mismatch"
  | "unexpected_required";

export interface LiveFormProblem {
  kind: LiveFormProblemKind;
  fieldName: string | null;
  label: string;
  fieldType: QuestionFieldType | null;
  options: string[];
  answer: string | null;
  /** True when the live form asks for something the plan never covered. */
  unexpected: boolean;
}

/**
 * The one planned field a filler could not write before preflight ran. Kept on
 * the attempt so a fill failure names the field instead of ending silently.
 */
export interface FillFailure {
  fieldName: string | null;
  fieldType: QuestionFieldType | null;
  label: string;
}

export type LiveFormCheck =
  { ok: true; problems: [] } | { ok: false; problems: LiveFormProblem[] };

export type LiveFormVerdict =
  | { outcome: "ok"; reviewFields: []; problems: [] }
  | {
      outcome: "needs_review" | "form_changed";
      reviewFields: LiveFormProblem[];
      problems: LiveFormProblem[];
    };

interface LiveOption {
  label: string;
  value: string;
}

interface LiveControl {
  key: string;
  name: string;
  label: string;
  fieldType: QuestionFieldType | null;
  required: boolean;
  disabled: boolean;
  hidden: boolean;
  /** `phone_country` is the dial-code half of the phone field, which is not a question (§10.4). */
  widget?: "custom_select" | "phone_country" | null;
  options: LiveOption[];
  value: string | null;
  checked: boolean | null;
  file: { name: string; size: number } | null;
}

const normaliseLabel = (raw: string) =>
  norm(
    raw
      .replaceAll("*", "")
      .replaceAll(/\(required\)/giu, "")
      .replace(/:\s*$/u, ""),
  );

/** The same address question under another country's wording: City/Locality, State/Province, Zip/Postal code. */
const ADDRESS_LABEL_GROUPS: readonly (readonly RegExp[])[] = [
  [/\bcity\b/u, /\blocalit(?:y|ies)\b/u, /\btown\b/u],
  [/\bstate\b/u, /\bprovince\b/u, /\bregion\b/u, /\badministrative area\b/u],
  [/\bzip\b/u, /\bzip code\b/u, /\bpostal code\b/u, /\bpostcode\b/u],
  [/\bcounty\b/u, /\bdistrict\b/u],
];

/**
 * Whether two labels name the same address question in different locales. A form that switches its country
 * re-keys City to Locality and State to Administrative Area; the person's city and state answers still apply.
 *
 * @param left One normalised label.
 * @param right Another normalised label.
 * @returns True when both fall in one address group.
 */
export function sameAddressQuestion(left: string, right: string) {
  if (left === "" || right === "") {
    return false;
  }

  return ADDRESS_LABEL_GROUPS.some(
    (group) =>
      group.some((pattern) => pattern.test(left)) &&
      group.some((pattern) => pattern.test(right)),
  );
}

export const isPositiveAnswer = (answer: string | null) =>
  answer !== null &&
  !["", "0", "false", "no", "unchecked"].includes(norm(answer));

function liveMatchesExpectation(
  expectation: LiveFormExpectation,
  control: LiveControl,
) {
  // A file control and a text control never answer the same question: the upload and the "enter the resume
  // manually" box share one label on live boards, and only the control of the planned kind may match.
  if ((control.fieldType === "file") !== (expectation.fieldType === "file")) {
    return false;
  }

  const wantedName = expectation.fieldName ?? "";
  const wanted = normaliseLabel(expectation.label);
  const live = normaliseLabel(control.label);

  if (wantedName !== "") {
    if (control.key === wantedName || control.name === wantedName) {
      return true;
    }

    return (
      wanted !== "" &&
      (live === wanted || sameAddressQuestion(live, wanted)) &&
      !control.hidden
    );
  }

  if (wanted === "" || live === "") {
    return false;
  }

  return (
    live === wanted ||
    live.includes(wanted) ||
    wanted.includes(live) ||
    sameAddressQuestion(live, wanted)
  );
}

const optionValueMatches = (option: LiveOption, wanted: string) => {
  const label = norm(option.label);
  const value = norm(option.value);

  if (wanted === "") {
    return false;
  }

  if (label === wanted || value === wanted) {
    return true;
  }

  return (
    (label !== "" && (label.startsWith(wanted) || wanted.startsWith(label))) ||
    (value !== "" && (value.startsWith(wanted) || wanted.startsWith(value)))
  );
};

function liveOptionPresent(control: LiveControl, answer: string) {
  const wanted = norm(answer);

  return control.options.some((option) => optionValueMatches(option, wanted));
}

const multiValueParts = (answer: string) =>
  answer
    .split(", ")
    .map((part) => norm(part))
    .filter((part) => part !== "");

function liveOptionsPresent(control: LiveControl, answer: string) {
  return multiValueParts(answer).every((wanted) =>
    control.options.some((option) => optionValueMatches(option, wanted)),
  );
}

function sameSelectedOptions(control: LiveControl, answer: string) {
  const selected = multiValueParts(control.value ?? "");
  const wanted = multiValueParts(answer);

  return (
    selected.length === wanted.length &&
    wanted.every((part) => selected.includes(part))
  );
}

function selectedOptionKeys(control: LiveControl) {
  const parts = multiValueParts(control.value ?? "");

  const keys = new Set(parts);

  for (const option of control.options) {
    if (
      parts.includes(norm(option.label)) ||
      parts.includes(norm(option.value))
    ) {
      keys.add(norm(option.label));
      keys.add(norm(option.value));
    }
  }

  return keys;
}

function liveOptionSelected(control: LiveControl, answer: string) {
  const wanted = norm(answer);

  if (wanted === "") {
    return false;
  }

  const keys = selectedOptionKeys(control);

  if (keys.has(wanted)) {
    return true;
  }

  for (const key of keys) {
    if (key === "") {
      continue;
    }

    if (
      key.startsWith(wanted) ||
      wanted.startsWith(key) ||
      key.includes(wanted)
    ) {
      return true;
    }
  }

  return false;
}

const digitsOf = (raw: string) => raw.replaceAll(/\D+/gu, "");

function samePhoneNumber(live: string, answer: string) {
  const left = digitsOf(live);
  const right = digitsOf(answer);

  if (left === "" || right === "") {
    return false;
  }

  if (left === right) {
    return true;
  }

  if (left.length === right.length + 1 && left.startsWith("1")) {
    return left.slice(1) === right;
  }

  return (
    right.length === left.length + 1 &&
    right.startsWith("1") &&
    right.slice(1) === left
  );
}

const ISO_DATE = /^(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})(?:$|[T ])/u;

function sameDate(live: string, answer: string) {
  const match = ISO_DATE.exec(answer);

  if (match?.groups === undefined) {
    return norm(live) === norm(answer);
  }

  const parts = (live.match(/\d+/gu) ?? []).map(Number);

  if (parts.length !== 3) {
    return false;
  }

  const year = Number(match.groups["year"]);
  const month = Number(match.groups["month"]);
  const day = Number(match.groups["day"]);

  return parts.includes(year) && parts.includes(month) && parts.includes(day);
}

function liveValueMatches(
  expectation: LiveFormExpectation,
  control: LiveControl,
) {
  const live = control.value ?? "";
  const answer = expectation.answer ?? "";

  if (expectation.fieldType === "phone") {
    return samePhoneNumber(live, answer);
  }

  if (expectation.fieldType === "date") {
    return sameDate(live, answer);
  }

  return norm(live) === norm(answer);
}

function untouchedOption(control: LiveControl) {
  return norm(control.value ?? "") === "" || control.checked === false;
}

function untouchedText(expectation: LiveFormExpectation, control: LiveControl) {
  const live = control.value ?? "";

  if (norm(live) === "") {
    return true;
  }

  if (expectation.fieldType !== "phone") {
    return false;
  }

  const digits = digitsOf(live);
  const answer = digitsOf(expectation.answer ?? "");

  return digits !== "" && digits.length <= 3 && answer.startsWith(digits);
}

function needsFill(expectation: LiveFormExpectation, control: LiveControl) {
  if (expectation.answer === null || norm(expectation.answer) === "") {
    return false;
  }

  if (expectation.fieldType === "file" || control.disabled) {
    return false;
  }

  if (expectation.fieldType === "checkbox") {
    return control.checked === false && isPositiveAnswer(expectation.answer);
  }

  if (optionField(expectation.fieldType)) {
    return untouchedOption(control);
  }

  return untouchedText(expectation, control);
}

function fileControlFor(
  controls: readonly LiveControl[],
  expectation: LiveFormExpectation,
) {
  const files = controls.filter((control) => control.fieldType === "file");
  const attached = files.filter((control) => control.file !== null);

  const exact = attached.filter(
    (control) => control.file?.name === expectation.file?.name,
  );

  if (exact.length === 1) {
    return exact[0];
  }

  const wanted = `${normaliseLabel(expectation.label)} ${norm(expectation.fieldName ?? "")}`;
  const resume = /resume|cv|curriculum/u.test(wanted);

  const hinted = resume
    ? attached.filter((control) =>
        /resume|cv|curriculum/u.test(
          `${normaliseLabel(control.label)} ${norm(control.key)}`,
        ),
      )
    : [];

  if (hinted.length === 1) {
    return hinted[0];
  }

  return attached.length === 1 ? attached[0] : undefined;
}

async function fillUntouched(
  scope: FormScope,
  expectations: readonly LiveFormExpectation[],
) {
  const live = await readLiveForm(scope);

  const fillFrom: (index: number) => Promise<boolean> = async (index) => {
    const expectation = expectations[index];

    if (expectation === undefined) {
      return false;
    }

    if (expectation.fieldType === "file") {
      return fillFrom(index + 1);
    }

    const control = live.controls.find((candidate) =>
      liveMatchesExpectation(expectation, candidate),
    );

    if (control === undefined || !needsFill(expectation, control)) {
      return fillFrom(index + 1);
    }

    const { answer } = expectation;

    const filled =
      answer !== null && (await fillField(scope, control.key, answer));

    const rest = await fillFrom(index + 1);

    return filled || rest;
  };

  return fillFrom(0);
}

async function menuOpened(page: Page, field: Locator) {
  try {
    await Promise.any([
      field
        .and(page.locator("[aria-expanded='true']"))
        .waitFor({ timeout: COMBOBOX_REVEAL_MS }),
      page
        .locator("[role='listbox']:visible")
        .first()
        .waitFor({ state: "visible", timeout: COMBOBOX_REVEAL_MS }),
    ]);

    return true;
  } catch {
    return false;
  }
}

async function openClosedComboboxes(scope: FormScope) {
  const fields = scope.root.locator("input[role='combobox']");
  const options = new Map<string, ComboboxOption[]>();

  const openFrom = async (index: number) => {
    if (index >= (await fields.count())) {
      return;
    }

    const field = fields.nth(index);

    const key =
      (await field.getAttribute("id")) ??
      (await field.getAttribute("name")) ??
      "";

    if (key !== "" && (await renderedOptionCount(scope.page, field)) === 0) {
      let opened: ComboboxOption[] = [];

      try {
        if ((await field.isVisible()) && (await field.isEnabled())) {
          await field.click({ timeout: COMBOBOX_MENU_MS });

          if (await menuOpened(scope.page, field)) {
            opened = await optionEntries(await comboboxList(scope.page, field));
          }
        }
      } catch {
        opened = [];
      }

      await field.press("Escape").catch(() => undefined);

      if (opened.length > 0) {
        options.set(key, opened);
      }
    }

    await openFrom(index + 1);
  };

  await openFrom(0);

  return options;
}

function optionField(fieldType: QuestionFieldType | null) {
  return (
    fieldType === "select" ||
    fieldType === "multiselect" ||
    fieldType === "radio" ||
    fieldType === "checkbox"
  );
}

const CUSTOM_SELECT_WAIT_MS = 8000;

function customSelectToggle(field: Locator) {
  return field
    .locator(
      "xpath=ancestor-or-self::div[contains(@class,'fab-Select')][1]//button[contains(@class,'fab-SelectToggle')]",
    )
    .first();
}

async function toggleFor(field: Locator) {
  const fab = customSelectToggle(field);

  if ((await fab.count()) > 0) {
    return fab;
  }

  const descendant = field.locator("[role='combobox']").first();

  if ((await descendant.count()) > 0) {
    return descendant;
  }

  return (await field.getAttribute("role")) === "combobox" ? field : null;
}

async function openCustomSelectMenu(
  page: Page,
  toggle: Locator,
  timeout = CUSTOM_SELECT_WAIT_MS,
) {
  await toggle.scrollIntoViewIfNeeded({ timeout: 1000 }).catch(() => undefined);
  await toggle.click({ timeout: 2000 }).catch(() => undefined);

  const controlsId = await toggle
    .getAttribute("aria-controls")
    .catch(() => null);

  const menu =
    controlsId === null || controlsId === ""
      ? page.locator("[role='listbox']:visible").first()
      : page.locator(`[id="${cssValue(controlsId)}"]`);

  try {
    await menu
      .locator("[role='option']")
      .first()
      .waitFor({ state: "attached", timeout });

    return menu;
  } catch {
    await page.keyboard.press("Escape").catch(() => undefined);

    return null;
  }
}

async function readCustomSelectOptions(page: Page, toggle: Locator) {
  const menu = await openCustomSelectMenu(page, toggle);

  if (menu === null) {
    return [];
  }

  const options = await menu
    .locator("[role='option']")
    .evaluateAll((elements) =>
      elements.map((element) => ({
        label: element.textContent.replaceAll(/\s+/gu, " ").trim(),
        value:
          element instanceof HTMLElement
            ? (element.dataset["value"] ?? "")
            : "",
      })),
    )
    .catch(() => []);

  await page.keyboard.press("Escape").catch(() => undefined);

  return options;
}

async function fillCustomSelect(
  scope: FormScope,
  field: Locator,
  value: string,
) {
  const toggle = await toggleFor(field);

  if (toggle === null) {
    return false;
  }

  const menu = await openCustomSelectMenu(scope.page, toggle);

  if (menu === null) {
    return false;
  }

  const options = menu.locator("[role='option']");
  const count = await options.count();

  const tryFrom: (index: number) => Promise<boolean> = async (index) => {
    if (index >= count) {
      return false;
    }

    const option = options.nth(index);
    const label = (await option.textContent().catch(() => "")) ?? "";

    const dataValue = await option
      .evaluate((element) =>
        element instanceof HTMLElement ? (element.dataset["value"] ?? "") : "",
      )
      .catch(() => "");

    const wanted = norm(value);
    const foldedLabel = norm(label);
    const foldedValue = norm(dataValue);

    if (
      foldedLabel === wanted ||
      (foldedValue !== "" && foldedValue === wanted) ||
      (wanted !== "" && foldedLabel.startsWith(wanted)) ||
      (wanted !== "" && foldedValue !== "" && foldedValue.startsWith(wanted)) ||
      (wanted !== "" && foldedLabel.includes(wanted))
    ) {
      await option
        .scrollIntoViewIfNeeded({ timeout: 1000 })
        .catch(() => undefined);
      await option.click({ timeout: 2000 }).catch(() => undefined);

      return true;
    }

    return tryFrom(index + 1);
  };

  const filled = await tryFrom(0);

  if (!filled) {
    await scope.page.keyboard.press("Escape").catch(() => undefined);
  }

  return filled;
}

async function readLiveForm(scope: FormScope) {
  return scope.root.evaluate((root) => {
    const dom = {
      byId: (id: string) => root.querySelector(`[id="${CSS.escape(id)}"]`),
      disabledOf: (element: Element) =>
        element.hasAttribute("disabled") ||
        element.getAttribute("aria-disabled") === "true",
      fieldTypeOf: (element: Element) => {
        if (element instanceof HTMLTextAreaElement) {
          return "textarea";
        }

        if (element instanceof HTMLSelectElement) {
          return "select";
        }

        if (!(element instanceof HTMLInputElement)) {
          return null;
        }

        if (
          element.getAttribute("role") === "combobox" ||
          element.getAttribute("aria-autocomplete") === "list" ||
          element.getAttribute("aria-haspopup") === "listbox"
        ) {
          return "select";
        }

        switch (element.type) {
          case "checkbox": {
            return "checkbox";
          }

          case "radio": {
            return "radio";
          }

          case "file": {
            return "file";
          }

          case "email": {
            return "email";
          }

          case "tel": {
            return "phone";
          }

          case "url": {
            return "url";
          }

          case "date": {
            return "date";
          }

          case "number": {
            return "number";
          }

          default: {
            return "text";
          }
        }
      },
      fileOf: (element: HTMLInputElement) => {
        const file = element.files?.[0];

        if (file !== undefined) {
          return { name: file.name, size: file.size };
        }

        const group = element.closest("[role='group']");
        const pill = group?.querySelector("[role='listitem'] span");
        const name = (pill?.textContent ?? "").replaceAll(/\s+/gu, " ").trim();

        return name === "" ? null : { name, size: -1 };
      },
      hiddenOf: (element: Element) => {
        if (element.closest("[hidden]") !== null) {
          return true;
        }

        const style = globalThis.getComputedStyle(element);

        return (
          style.display === "none" ||
          style.visibility === "hidden" ||
          element.getAttribute("aria-hidden") === "true"
        );
      },
      /**
       * Whether the control is the dial-code half of the phone field. Live boards split Phone into a country
       * combobox and the number, both in one wrapper: the code follows the phone answer, so it is never an
       * extra question the plan must answer.
       * @param element The control being read.
       * @returns True when the control is the phone field's country selector.
       */
      isPhoneCountryOf: (element: Element) => {
        const named = `${element.getAttribute("id") ?? ""} ${element.getAttribute("name") ?? ""} ${element.getAttribute("aria-label") ?? ""}`;

        const dialCode =
          /phone.{0,20}country|country.{0,20}(?:code|phone)|dial(?:ling)?.{0,4}code/iu.test(
            named,
          ) ||
          /dial(?:ling)?.{0,4}code/iu.test(
            dom.textOf(element.closest("label")),
          );

        if (dialCode) {
          const form = element.closest("form") ?? element.ownerDocument;

          return form.querySelector("input[type='tel']") !== null;
        }

        if (element.getAttribute("role") !== "combobox") {
          return false;
        }

        const wrapper = element.closest(
          ".phone-input, .crc-form-row, .field-wrapper",
        );

        return (
          wrapper !== null &&
          wrapper.querySelector("input[type='tel']") !== null
        );
      },
      /**
       * Whether a select's shown text is its prompt rather than a chosen value.
       * @param text The text the widget shows.
       * @returns True for a placeholder such as "Select a state".
       */
      blankOptionText: (text: string) =>
        /^(?:-|–|none|no answer|prefer not to say|keine angabe|bitte wählen|please select|select|select an option|select a state|choose an option)$/iu.test(
          text.trim(),
        ),
      /**
       * The text a select widget shows for its chosen option. react-select and Paylocity's input-select keep it
       * in their own node beside the search input.
       * @param element The select's search input.
       * @returns The chosen label, or an empty string when nothing is chosen.
       */
      shownSelectValueOf: (element: Element) => {
        let node = element.parentElement;

        for (let depth = 0; depth < 4 && node !== null; depth += 1) {
          const shown = node.querySelector(
            ".select__single-value, .Select-value-label, [class*='single-value']",
          );

          const text = dom.textOf(shown);

          if (text !== "") {
            return text;
          }

          node = node.parentElement;
        }

        return "";
      },
      hostNameOf: (element: Element) => {
        let node = element.parentElement;

        while (node !== null && node !== root) {
          const name = node.getAttribute("name") ?? "";
          const id = node.getAttribute("id") ?? "";

          if (node.tagName.includes("-") && name !== "") {
            return name;
          }

          if (node.tagName.includes("-") && id.startsWith("rec-form_")) {
            return id;
          }

          node = node.parentElement;
        }

        return "";
      },
      keyOf: (element: Element) => {
        const ownName = element.getAttribute("name") ?? "";
        const ownId = element.getAttribute("id") ?? "";

        if (ownName.startsWith("rec-form_")) {
          return ownName;
        }

        if (ownId.startsWith("rec-form_")) {
          return ownId;
        }

        const host = dom.hostNameOf(element);

        if (host !== "") {
          return host;
        }

        if (ownName !== "") {
          return ownName;
        }

        if (ownId !== "") {
          return ownId;
        }

        const entry = element.closest("[class*='fieldEntry']");

        const forId = entry?.querySelector("label[for]")?.getAttribute("for");

        if (forId !== null && forId !== undefined && forId !== "") {
          return forId;
        }

        return dom.namelessOf(element)
          ? (dom.labelBeforeOf(element)?.text ?? "")
          : "";
      },
      /**
       * Whether a control carries neither a name nor an id.
       * @param element The control being read.
       * @returns True when only the printed label can identify it.
       */
      namelessOf: (element: Element) =>
        (element.getAttribute("name") ?? "") === "" &&
        (element.getAttribute("id") ?? "") === "",
      /**
       * The label a field wrapper prints before its control, for a form whose controls carry no name, id or
       * `label[for]`. Screen-reader-only text and help text are skipped, and the required asterisk is removed
       * from the text and reported separately.
       * @param element The control being read.
       * @returns The label text and whether it carries the board's required marker, or null.
       */
      labelBeforeOf: (element: Element) => {
        let node: Element = element;

        for (let depth = 0; depth < 5; depth += 1) {
          const parent: Element | null = node.parentElement;

          if (parent === null) {
            break;
          }

          for (const child of parent.children) {
            if (child === node) {
              break;
            }

            if (
              child.matches("input, select, textarea, button") ||
              child.hasAttribute("hidden") ||
              child.getAttribute("aria-hidden") === "true" ||
              (child instanceof HTMLElement &&
                (child.dataset.testid ?? "").includes("screen-reader")) ||
              /screen-reader|visually-hidden|sr-only/u.test(child.className)
            ) {
              continue;
            }

            const raw = child.textContent.replaceAll(/\s+/gu, " ").trim();

            if (raw === "" || raw.length > 120) {
              continue;
            }

            return {
              required: /[*✱]/u.test(raw),
              text: dom.textOf(child).replaceAll(/[*✱]/gu, "").trim(),
            };
          }

          node = parent;
        }

        return null;
      },
      labelFor: (element: Element) => {
        const group = element.closest("[role='group'][aria-labelledby]");
        const labelledBy = group?.getAttribute("aria-labelledby");

        if (labelledBy !== null && labelledBy !== undefined) {
          const text = labelledBy
            .split(/\s+/u)
            .map((id) => dom.textOf(dom.byId(id)))
            .filter((part) => part !== "")
            .join(" ");

          if (text !== "") {
            return text;
          }
        }

        const ariaLabel = element.getAttribute("aria-label");

        if (ariaLabel !== null && ariaLabel.trim() !== "") {
          return ariaLabel;
        }

        const ids = element.getAttribute("aria-labelledby");

        if (ids !== null) {
          const text = ids
            .split(/\s+/u)
            .map((id) => dom.textOf(dom.byId(id)))
            .filter((part) => part !== "")
            .join(" ");

          if (text !== "") {
            return text;
          }
        }

        const id = element.getAttribute("id");

        if (id !== null && id !== "") {
          for (const label of root.querySelectorAll("label[for]")) {
            if (label.getAttribute("for") === id) {
              return dom.ownTextOf(label);
            }
          }
        }

        const wrapping = element.closest("label");

        if (wrapping !== null) {
          const labelIds = wrapping.getAttribute("aria-labelledby");

          if (labelIds !== null) {
            const text = labelIds
              .split(/\s+/u)
              .map((value) => dom.textOf(dom.byId(value)))
              .filter((part) => part !== "")
              .join(" ");

            if (text !== "") {
              return text;
            }
          }

          return dom.ownTextOf(wrapping);
        }

        const before = dom.labelBeforeOf(element);

        return before === null
          ? (element.getAttribute("name") ?? "")
          : before.text;
      },
      nameOf: (element: Element) => {
        const own = element.getAttribute("name") ?? "";

        return own.startsWith("rec-form_") ? own : dom.keyOf(element);
      },
      optionLabel: (element: HTMLInputElement) => {
        const wrapping = element.closest("label");

        if (wrapping !== null) {
          return dom.textOf(wrapping);
        }

        const id = element.getAttribute("id");

        if (id !== null && id !== "") {
          for (const label of root.querySelectorAll("label[for]")) {
            if (label.getAttribute("for") === id) {
              return dom.textOf(label);
            }
          }
        }

        return (
          element.getAttribute("aria-label") ??
          element.getAttribute("value") ??
          ""
        );
      },
      starredMarker: (node: Element | null) =>
        [...(node?.querySelectorAll("[aria-hidden='true']") ?? [])].some(
          (marker) => marker.textContent.trim() === "*",
        ),
      requiredOf: (element: Element) => {
        if (
          element.getAttribute("aria-required") === "true" ||
          element.hasAttribute("required") ||
          element.closest(".form-required") !== null
        ) {
          return true;
        }

        const group = element.closest("[role='group'][aria-required]");

        if (group?.getAttribute("aria-required") === "true") {
          return true;
        }

        const id = element.getAttribute("id");

        const own =
          id === null
            ? null
            : root.querySelector(`label[for="${CSS.escape(id)}"]`);

        if (dom.starredMarker(own)) {
          return true;
        }

        if (
          own !== null &&
          /(?:\(required\)|\bpflichtfeld\b)/iu.test(own.textContent)
        ) {
          return true;
        }

        const labelled = element.closest("[role='group'][aria-labelledby]");
        const ids = labelled?.getAttribute("aria-labelledby") ?? "";

        if (
          ids
            .split(/\s+/u)
            .filter((value) => value !== "")
            .some((value) => dom.starredMarker(dom.byId(value)))
        ) {
          return true;
        }

        return dom.namelessOf(element)
          ? (dom.labelBeforeOf(element)?.required ?? false)
          : false;
      },
      textOf: (node: Node | null) =>
        (node?.textContent ?? "").replaceAll(/\s+/gu, " ").trim(),
      // A design-system label wraps its own control, whose chosen value is not part of the question.
      ownTextOf: (node: Element | null) => {
        if (node === null) {
          return "";
        }

        const clone = node.cloneNode(true);

        if (!(clone instanceof Element)) {
          return dom.textOf(node);
        }

        for (const child of clone.querySelectorAll(
          "input, select, textarea, [role='combobox'], [role='listbox'], [class*='single-value'], [class*='Select-value']",
        )) {
          child.remove();
        }

        return dom.textOf(clone);
      },
    };

    const controls: LiveControl[] = [];
    const seenRadios = new Set<string>();
    const seenCheckboxGroups = new Set<string>();

    for (const element of root.querySelectorAll("input, select, textarea")) {
      if (element instanceof HTMLInputElement && element.type === "hidden") {
        continue;
      }

      if (
        element instanceof HTMLInputElement &&
        element.closest("lyte-search") !== null &&
        (element.getAttribute("name") ?? "") === ""
      ) {
        continue;
      }

      const fieldType = dom.fieldTypeOf(element);

      if (fieldType === null) {
        continue;
      }

      const yesNoGroup = element.closest("[class*='yesno']");

      const pressedButtons = [
        ...(yesNoGroup === null
          ? (element.parentElement?.querySelectorAll<HTMLButtonElement>(
              "button[aria-pressed]",
            ) ?? [])
          : yesNoGroup.querySelectorAll<HTMLButtonElement>("button")),
      ];

      if (pressedButtons.length > 0) {
        const titleId =
          element.getAttribute("name") ?? element.getAttribute("id") ?? "";

        const title =
          titleId === ""
            ? null
            : root.querySelector(`label[for="${CSS.escape(titleId)}"]`);

        const pressed =
          pressedButtons.find(
            (button) => button.getAttribute("aria-pressed") === "true",
          ) ??
          (yesNoGroup !== null &&
          element instanceof HTMLInputElement &&
          element.checked
            ? (pressedButtons.find(
                (button) =>
                  dom.textOf(button) ===
                  element.value.replaceAll(/\s+/gu, " ").trim(),
              ) ?? null)
            : null);

        controls.push({
          checked: pressed !== null,
          disabled: pressedButtons.every((button) => dom.disabledOf(button)),
          fieldType: "radio",
          file: null,
          hidden: pressedButtons.every((button) => dom.hiddenOf(button)),
          key: dom.nameOf(element),
          label: title === null ? dom.labelFor(element) : dom.textOf(title),
          name: dom.nameOf(element),
          options: pressedButtons.map((button) => ({
            label: dom.textOf(button),
            value: dom.textOf(button),
          })),
          required:
            dom.requiredOf(element) ||
            (title instanceof HTMLElement &&
              /(?:^|\s)_required_/u.test(title.className)),
          value: pressed === null ? null : dom.textOf(pressed),
        });

        continue;
      }

      if (fieldType === "radio" && element instanceof HTMLInputElement) {
        if (seenRadios.has(element.name)) {
          continue;
        }

        seenRadios.add(element.name);

        const group = [...root.querySelectorAll("input[type='radio']")].filter(
          (candidate): candidate is HTMLInputElement =>
            candidate instanceof HTMLInputElement &&
            candidate.name === element.name,
        );

        const checked = group.find((candidate) => candidate.checked) ?? null;

        controls.push({
          checked: checked !== null,
          disabled: group.every((candidate) => dom.disabledOf(candidate)),
          fieldType,
          file: null,
          hidden: group.every((candidate) => dom.hiddenOf(candidate)),
          key: element.name,
          label: dom.labelFor(element),
          name: element.name,
          options: group.map((candidate) => ({
            label: dom.optionLabel(candidate),
            value: candidate.value,
          })),
          required: group.some((candidate) => dom.requiredOf(candidate)),
          value: checked === null ? null : dom.optionLabel(checked),
        });

        continue;
      }

      if (element instanceof HTMLSelectElement) {
        const fab = element.closest(".fab-Select");

        if (fab !== null) {
          const content = fab.querySelector(".fab-SelectToggle__content");

          const placeholder = fab.querySelector(
            ".fab-SelectToggle__placeholder",
          );

          const shown = placeholder === null ? dom.textOf(content) : "";

          controls.push({
            checked: null,
            disabled: dom.disabledOf(element),
            fieldType,
            file: null,
            hidden: false,
            key: dom.keyOf(element),
            label: dom.labelFor(element),
            name: dom.nameOf(element),
            options: [],
            required: dom.requiredOf(element),
            value: shown,
            widget: "custom_select",
          });

          continue;
        }

        const selected = [...element.selectedOptions];

        const blank = selected.every(
          (option) =>
            option.value === "" || dom.blankOptionText(dom.textOf(option)),
        );

        controls.push({
          checked: null,
          disabled: dom.disabledOf(element),
          fieldType,
          file: null,
          hidden: dom.hiddenOf(element),
          key: dom.keyOf(element),
          label: dom.labelFor(element),
          name: dom.nameOf(element),
          options: [...element.options].map((option) => ({
            label: dom.textOf(option),
            value: option.value,
          })),
          required: dom.requiredOf(element),
          value: blank
            ? ""
            : selected.map((option) => dom.textOf(option)).join(", "),
          widget: dom.isPhoneCountryOf(element) ? "phone_country" : null,
        });

        continue;
      }

      if (element instanceof HTMLInputElement) {
        if (fieldType === "checkbox") {
          if (element.name !== "") {
            if (seenCheckboxGroups.has(element.name)) {
              continue;
            }

            seenCheckboxGroups.add(element.name);

            const group = [
              ...root.querySelectorAll("input[type='checkbox']"),
            ].filter(
              (candidate): candidate is HTMLInputElement =>
                candidate instanceof HTMLInputElement &&
                candidate.name === element.name,
            );

            const legend =
              element.closest("fieldset")?.querySelector("legend") ?? null;

            const checkedLabels = group.flatMap((candidate) =>
              candidate.checked ? [dom.optionLabel(candidate)] : [],
            );

            controls.push({
              checked: group.some((candidate) => candidate.checked),
              disabled: group.every((candidate) => dom.disabledOf(candidate)),
              fieldType,
              file: null,
              hidden: group.every((candidate) => dom.hiddenOf(candidate)),
              key: dom.keyOf(element),
              label:
                legend === null ? dom.labelFor(element) : dom.textOf(legend),
              name: element.name,
              options: group.map((candidate) => ({
                label: dom.optionLabel(candidate),
                value: candidate.value,
              })),
              required: group.some((candidate) => dom.requiredOf(candidate)),
              value: checkedLabels.join(", "),
            });

            continue;
          }

          controls.push({
            checked: element.checked,
            disabled: dom.disabledOf(element),
            fieldType,
            file: null,
            hidden: dom.hiddenOf(element),
            key: dom.keyOf(element),
            label: dom.labelFor(element),
            name: dom.nameOf(element),
            options: [],
            required: dom.requiredOf(element),
            value: element.checked ? "true" : "false",
          });

          continue;
        }

        if (fieldType === "file") {
          controls.push({
            checked: null,
            disabled: dom.disabledOf(element),
            fieldType,
            file: dom.fileOf(element),
            hidden: dom.hiddenOf(element),
            key: dom.keyOf(element),
            label: dom.labelFor(element),
            name: dom.nameOf(element),
            options: [],
            required: dom.requiredOf(element),
            value: null,
          });

          continue;
        }

        if (fieldType === "select") {
          const listboxId = element.getAttribute("aria-controls") ?? "";
          const listbox = listboxId === "" ? null : dom.byId(listboxId);

          const options =
            listbox === null
              ? []
              : [...listbox.querySelectorAll("[role='option']")].map(
                  (option) => ({
                    label: dom.textOf(option),
                    value:
                      (option instanceof HTMLElement
                        ? option.dataset.value
                        : null) ??
                      option.getAttribute("value") ??
                      dom.textOf(option),
                  }),
                );

          const shown = dom.shownSelectValueOf(element);

          // "Select a state" is the widget's prompt, not a chosen value.
          let selected = dom.blankOptionText(shown) ? "" : shown;

          if (selected === "") {
            const hidden = [
              ...root.querySelectorAll("input[type='hidden']"),
            ].find(
              (candidate) => candidate.getAttribute("name") === element.id,
            );

            const raw = hidden instanceof HTMLInputElement ? hidden.value : "";

            const matched = options.find(
              (option) =>
                option.value === raw ||
                option.label.toLowerCase() === raw.toLowerCase(),
            );

            selected = matched?.label ?? raw;
          }

          if (selected === "" && shown === "" && element.value.trim() !== "") {
            selected = element.value;
          }

          controls.push({
            checked: null,
            disabled: dom.disabledOf(element),
            fieldType,
            file: null,
            hidden: dom.hiddenOf(element),
            key: dom.keyOf(element),
            label: dom.labelFor(element),
            name: dom.nameOf(element),
            options,
            required: dom.requiredOf(element),
            value: selected,
            widget: dom.isPhoneCountryOf(element) ? "phone_country" : null,
          });

          continue;
        }

        controls.push({
          checked: null,
          disabled: dom.disabledOf(element),
          fieldType,
          file: null,
          hidden: dom.hiddenOf(element),
          key: dom.keyOf(element),
          label: dom.labelFor(element),
          name: dom.nameOf(element),
          options: [],
          required: dom.requiredOf(element),
          value: element.value,
        });

        continue;
      }

      if (element instanceof HTMLTextAreaElement) {
        controls.push({
          checked: null,
          disabled: dom.disabledOf(element),
          fieldType,
          file: null,
          hidden: dom.hiddenOf(element),
          key: dom.keyOf(element),
          label: dom.labelFor(element),
          name: dom.nameOf(element),
          options: [],
          required: dom.requiredOf(element),
          value: element.value,
        });
      }
    }

    for (const host of root.querySelectorAll("crux-picklist-component")) {
      const id = host.getAttribute("id") ?? "";

      if (id === "") {
        continue;
      }

      const button = host.querySelector("lyte-drop-button, [role='combobox']");
      const placeholder = host.querySelector(".lyteDropPlaceholderNormal");
      const shown = dom.textOf(button ?? null);
      const placeholderText = dom.textOf(placeholder ?? null);

      const blank =
        shown === "" || shown === "-None-" || shown === placeholderText;

      const row = host.closest(
        ".crc-form-row, [class*='form-field'], [class*='field']",
      );

      const labelNode = row?.querySelector("label, legend") ?? null;
      const label = dom.textOf(labelNode) || dom.labelFor(host);

      const required =
        row?.querySelector(
          "[class*='mandatory'], [class*='Mandatory'], [class*='required'], [class*='Required']",
        ) !== null || host.querySelector("[class*='mandatoryField']") !== null;

      controls.push({
        checked: null,
        disabled: false,
        fieldType: "select",
        file: null,
        hidden: false,
        key: id,
        label,
        name: id,
        options: [],
        required,
        value: blank ? "" : shown,
        widget: "custom_select",
      });
    }

    const attachedFileInput = [
      ...root.querySelectorAll("input[type='file']"),
    ].some(
      (element) =>
        element instanceof HTMLInputElement && (element.files?.length ?? 0) > 0,
    );

    if (!attachedFileInput) {
      for (const list of root.querySelectorAll(
        "[data-fabric-component='FileUploadList']",
      )) {
        const nameNode =
          list.querySelector("[class*='name']") ??
          [...list.querySelectorAll("span, a, p")].find((node) =>
            /\.\w{2,5}$/u.test(node.textContent.trim()),
          ) ??
          null;

        const fileName = dom.textOf(nameNode);

        if (fileName === "" || !/\.\w{2,5}$/u.test(fileName)) {
          continue;
        }

        const row = list.closest(
          "[class*='field'], [class*='Field'], [class*='form-row']",
        );

        const labelNode = row?.querySelector("label, legend") ?? null;

        controls.push({
          checked: null,
          disabled: false,
          fieldType: "file",
          file: { name: fileName, size: -1 },
          hidden: false,
          key: "",
          label: dom.textOf(labelNode) || "Resume",
          name: "",
          options: [],
          required: false,
          value: null,
        });
      }

      // The classic upload widget removes its file input once the board has the file and shows the name
      // instead. Read that as the attached file, or a complete form would look like it never got a resume.
      for (const group of root.querySelectorAll(
        "[role='group'][aria-labelledby^='upload-label']",
      )) {
        if (group.querySelector("input[type='file']") !== null) {
          continue;
        }

        const labelId = group.getAttribute("aria-labelledby") ?? "";
        const key = labelId.replace(/^upload-label-/u, "");
        const wrapper = group.parentElement ?? group;

        const fileNameNode = [...wrapper.querySelectorAll("span, a, p, div")]
          .map((node) => dom.textOf(node))
          .find((text) => /^[^\s/\\]+\.[a-z0-9]{2,5}$/iu.test(text));

        const fileName =
          fileNameNode ??
          /(?<file>[^\s*/\\:]+\.(?:pdf|docx?|txt|rtf))/iu.exec(
            dom.textOf(wrapper),
          )?.groups?.["file"] ??
          "";

        if (key === "" || fileName === "") {
          continue;
        }

        const labelNode = group.querySelector("[id^='upload-label']") ?? null;

        controls.push({
          checked: null,
          disabled: false,
          fieldType: "file",
          file: { name: fileName, size: -1 },
          hidden: false,
          key,
          label: dom.textOf(labelNode) || "Resume",
          name: key,
          options: [],
          required: group.getAttribute("aria-required") === "true",
          value: null,
        });
      }
    }

    return { controls };
  });
}

const missingFormProblem = () =>
  ({
    answer: null,
    fieldName: null,
    fieldType: null,
    kind: "field_missing",
    label: "application form",
    options: [],
    unexpected: false,
  }) satisfies LiveFormProblem;

const BLANK_TEXT_FIELD_TYPES = new Set<QuestionFieldType>([
  "date",
  "email",
  "number",
  "phone",
  "text",
  "textarea",
  "url",
]);

const isBlankValueField = (fieldType: QuestionFieldType) =>
  fieldType === "select" || BLANK_TEXT_FIELD_TYPES.has(fieldType);

const checkLiveForm: (
  scope: FormScope,
  expectations: readonly LiveFormExpectation[],
) => Promise<LiveFormCheck> = async (scope, expectations) => {
  const live = await readLiveForm(scope);

  const discovered = await openClosedComboboxes(scope);

  for (const control of live.controls) {
    if (control.fieldType !== "select" || control.options.length > 0) {
      continue;
    }

    const options = discovered.get(control.key) ?? discovered.get(control.name);

    if (options !== undefined) {
      control.options = options;
    }
  }

  const discoverFrom: (index: number) => Promise<void> = async (index) => {
    const control = live.controls[index];

    if (control === undefined) {
      return;
    }

    if (control.widget === "custom_select" && control.options.length === 0) {
      const field = fieldById(scope, control.key).first();
      const toggle = await toggleFor(field);

      if (toggle !== null && (await toggle.count()) > 0) {
        const options = await readCustomSelectOptions(scope.page, toggle);

        if (options.length > 0) {
          control.options = options;
        }
      }
    }

    await discoverFrom(index + 1);
  };

  await discoverFrom(0);

  const problems = new Map<string, LiveFormProblem>();
  const matched = new Map<string, LiveFormExpectation>();

  const add = (problem: LiveFormProblem) => {
    problems.set(
      `${problem.kind}\u0000${problem.fieldName ?? ""}\u0000${problem.label}`,
      problem,
    );
  };

  const controlFor = (expectation: LiveFormExpectation) => {
    const wanted = expectation.fieldName ?? "";

    // An exact name or id wins over any label match: a live form can repeat "City" (contact, employer,
    // school), and a label match must never hand one section's answer to another's control.
    if (wanted !== "") {
      const exact = live.controls.find(
        (candidate) =>
          candidate.widget !== "phone_country" &&
          (candidate.key === wanted || candidate.name === wanted),
      );

      if (exact !== undefined) {
        return exact;
      }
    }

    return live.controls.find(
      (candidate) =>
        candidate.widget !== "phone_country" &&
        liveMatchesExpectation(expectation, candidate),
    );
  };

  for (const expectation of expectations) {
    const control =
      controlFor(expectation) ??
      (expectation.fieldType === "file"
        ? fileControlFor(live.controls, expectation)
        : undefined);

    if (control === undefined) {
      // A control the form does not render is a change only when it owed an answer (§10.4): an optional
      // question folded behind "Enter manually" is not a difference, but a missing required field is.
      if (
        !expectation.required &&
        (expectation.answer === null || norm(expectation.answer) === "") &&
        expectation.file === null
      ) {
        continue;
      }

      add({
        answer: expectation.answer,
        fieldName: expectation.fieldName,
        fieldType: expectation.fieldType,
        kind: "field_missing",
        label: expectation.label,
        options: [...expectation.options],
        unexpected: false,
      });

      continue;
    }

    matched.set(control.key, expectation);

    if (expectation.fieldType === "file") {
      if (
        expectation.file !== null &&
        (control.file === null ||
          control.file.name !== expectation.file.name ||
          (control.file.size !== -1 &&
            control.file.size !== expectation.file.size))
      ) {
        add({
          answer: expectation.file.name,
          fieldName: expectation.fieldName,
          fieldType: expectation.fieldType,
          kind: "file_mismatch",
          label: expectation.label,
          options: [],
          unexpected: false,
        });
      }

      continue;
    }

    if (control.disabled) {
      const unanswered =
        expectation.answer === null || norm(expectation.answer) === "";

      // A control the board keeps disabled is not something the fill can write, and an unanswered control
      // that already holds nothing (an unchecked consent checkbox, for one) is not a wrong answer. Anything
      // else stays a difference the person must see.
      const empty =
        expectation.fieldType === "checkbox"
          ? control.checked === false
          : norm(control.value ?? "") === "" && control.file === null;

      if (!(unanswered && empty)) {
        add({
          answer: expectation.answer,
          fieldName: expectation.fieldName,
          fieldType: expectation.fieldType,
          kind: "value_mismatch",
          label: expectation.label,
          options: [...expectation.options],
          unexpected: false,
        });
      }

      continue;
    }

    const { answer } = expectation;

    if (answer === null || norm(answer) === "") {
      if (expectation.fieldType === "checkbox" && control.checked !== false) {
        add({
          answer,
          fieldName: expectation.fieldName,
          fieldType: expectation.fieldType,
          kind: "checkbox_mismatch",
          label: expectation.label,
          options: [...expectation.options],
          unexpected: false,
        });
      } else if (
        isBlankValueField(expectation.fieldType) &&
        norm(control.value ?? "") !== ""
      ) {
        add({
          answer,
          fieldName: expectation.fieldName,
          fieldType: expectation.fieldType,
          kind: "value_mismatch",
          label: expectation.label,
          options: [...expectation.options],
          unexpected: false,
        });
      }

      continue;
    }

    if (
      optionField(expectation.fieldType) &&
      expectation.fieldType !== "checkbox"
    ) {
      const multi = expectation.fieldType === "multiselect";
      const present = multi ? liveOptionsPresent : liveOptionPresent;

      const selected = multi
        ? sameSelectedOptions(control, answer)
        : liveOptionSelected(control, answer);

      if (expectation.options.length > 0 && !present(control, answer)) {
        add({
          answer,
          fieldName: expectation.fieldName,
          fieldType: expectation.fieldType,
          kind: "option_missing",
          label: expectation.label,
          options: control.options.map((option) => option.label),
          unexpected: false,
        });

        continue;
      }

      if (!selected) {
        add({
          answer,
          fieldName: expectation.fieldName,
          fieldType: expectation.fieldType,
          kind: "option_not_selected",
          label: expectation.label,
          options: control.options.map((option) => option.label),
          unexpected: false,
        });
      }

      continue;
    }

    if (expectation.fieldType === "checkbox") {
      if (control.checked !== isPositiveAnswer(answer)) {
        add({
          answer,
          fieldName: expectation.fieldName,
          fieldType: expectation.fieldType,
          kind: "checkbox_mismatch",
          label: expectation.label,
          options: [...expectation.options],
          unexpected: false,
        });
      }

      continue;
    }

    if (!liveValueMatches(expectation, control)) {
      add({
        answer,
        fieldName: expectation.fieldName,
        fieldType: expectation.fieldType,
        kind: "value_mismatch",
        label: expectation.label,
        options: [...expectation.options],
        unexpected: false,
      });
    }
  }

  for (const control of live.controls) {
    if (!control.required || control.disabled || control.hidden) {
      continue;
    }

    // The dial-code half of the phone field is set from the phone answer itself, never a separate question.
    if (control.widget === "phone_country") {
      continue;
    }

    if (isTemplateLeftover(control.label)) {
      continue;
    }

    const expectation =
      matched.get(control.key) ??
      expectations.find((candidate) =>
        liveMatchesExpectation(candidate, control),
      );

    const covered =
      expectation !== undefined &&
      (expectation.fieldType === "file"
        ? expectation.file !== null
        : expectation.answer !== null && norm(expectation.answer) !== "");

    if (covered) {
      continue;
    }

    add({
      answer: expectation?.answer ?? null,
      fieldName: control.key === "" ? null : control.key,
      fieldType: control.fieldType,
      kind: "unexpected_required",
      label: control.label.replaceAll("*", "").trim(),
      options: control.options.map((option) => option.label),
      unexpected: true,
    });
  }

  const sorted = [...problems.values()];

  return sorted.length === 0
    ? { ok: true, problems: [] }
    : { ok: false, problems: sorted };
};

function unexpectedFieldNeedsReview(problem: LiveFormProblem) {
  if (problem.fieldType === "file") {
    return false;
  }

  if (isTemplateLeftover(problem.label)) {
    return false;
  }

  const mapping =
    problem.label === ""
      ? null
      : mapQuestionByRules(problem.label, problem.fieldName ?? "");

  if (mapping === null) {
    return problem.fieldType !== "textarea";
  }

  return mapping.kind === "fact";
}

const decideLiveFormVerdict: (check: LiveFormCheck) => LiveFormVerdict = (
  check,
) => {
  if (check.ok) {
    return { outcome: "ok", problems: [], reviewFields: [] };
  }

  const reviewFields = check.problems.filter(
    (problem) =>
      problem.kind === "unexpected_required" &&
      unexpectedFieldNeedsReview(problem),
  );

  return {
    outcome: reviewFields.length > 0 ? "needs_review" : "form_changed",
    problems: check.problems,
    reviewFields,
  };
};

/**
 * The shared preflight every ATS flow calls after filling and uploading and
 * before Submit. A form that no longer matches the plan never submits: a
 * missing durable Fact becomes a Review, and anything else is a form change.
 *
 * It first re-applies any approved answer whose live control is still at its
 * untouched default (an empty select, a blank field, a phone holding only its
 * dial code). That is the state a live board shows between "the resume
 * uploaded" and "the filler reached the field", and judging it as a change is
 * what stopped every real Greenhouse/Lever send (issue #757). Only approved
 * answers are written, and only into controls the plan already owns.
 *
 * The reads happen against one verified live form root only. A page with a
 * second form, or a hidden duplicate control, never contributes an answer to
 * the plan that was approved.
 *
 * @param target The verified form scope, or the page to resolve one from.
 * @param expectations Every planned answer, option, file and consent.
 * @param formSelector The one live form selector, when a page is passed.
 * @returns The preflight outcome for this attempt.
 */
export const preflightForm: (
  target: Page | FormScope,
  expectations: readonly LiveFormExpectation[],
  formSelector?: string,
) => Promise<LiveFormVerdict> = async (
  target,
  expectations,
  formSelector = "form#application-form",
) => {
  const scope = isFormScope(target)
    ? target
    : await openForm(target, formSelector);

  if (scope === null) {
    return decideLiveFormVerdict({
      ok: false,
      problems: [missingFormProblem()],
    });
  }

  await waitForStableForm(scope);

  const settleFrom: (pass: number) => Promise<void> = async (pass) => {
    if (pass >= 2) {
      return;
    }

    if (!(await fillUntouched(scope, expectations))) {
      return;
    }

    await waitForStableForm(scope);
    await settleFrom(pass + 1);
  };

  await settleFrom(0);

  return decideLiveFormVerdict(await checkLiveForm(scope, expectations));
};

async function primePhoneCountry(scope: FormScope, field: Locator) {
  const row = field
    .locator(
      "xpath=ancestor::*[contains(@class,'crc-form-row') or contains(@class,'phone-input') or contains(@class,'field-wrapper')][1]",
    )
    .first();

  if ((await row.count()) === 0) {
    return;
  }

  const combo = row.locator("[role='combobox']").first();

  if ((await combo.count()) === 0) {
    return;
  }

  const controlsId = await combo
    .getAttribute("aria-controls")
    .catch(() => null);

  await combo.click({ timeout: 2000 }).catch(() => undefined);

  const menu =
    controlsId === null || controlsId === ""
      ? scope.page.locator("[role='listbox']:visible").first()
      : scope.page.locator(`[id="${cssValue(controlsId)}"]`);

  const selected = menu
    .locator("[role='option'][aria-selected='true']")
    .first();

  try {
    await selected.waitFor({
      state: "attached",
      timeout: CUSTOM_SELECT_WAIT_MS,
    });
    await selected.click({ timeout: 2000 });
  } catch {
    await scope.page.keyboard.press("Escape").catch(() => undefined);
  }
}

async function hasSeparateCountryCombobox(field: Locator) {
  return await field
    .evaluate((element) => {
      const row = element.closest(
        ".crc-form-row, .phone-input, .field-wrapper",
      );

      if (row === null) {
        return false;
      }

      return [...row.querySelectorAll("[role='combobox']")].some(
        (candidate) => !candidate.contains(element),
      );
    })
    .catch(() => false);
}

export async function fillField(scope: FormScope, id: string, value: string) {
  let field = controlById(scope, id);

  if ((await field.count()) === 0) {
    field = fieldById(scope, id);
  }

  if ((await field.count()) === 0) {
    return false;
  }

  const customSelect = await field
    .evaluate((element) => {
      if (element instanceof HTMLSelectElement) {
        return element.closest(".fab-Select") !== null;
      }

      return (
        element.tagName.toLowerCase() === "crux-picklist-component" ||
        element.closest("crux-picklist-component") !== null
      );
    })
    .catch(() => false);

  if (customSelect) {
    return await fillCustomSelect(scope, field, value);
  }

  const group = await checkboxGroup(scope.root, id);

  if (group !== null) {
    return fillCheckboxGroup(group, value);
  }

  const selectLike = await field
    .evaluate((element) => {
      if (element.getAttribute("role") === "combobox") {
        return true;
      }

      if (element.getAttribute("aria-autocomplete") === "list") {
        return true;
      }

      if (element.getAttribute("aria-haspopup") === "listbox") {
        return true;
      }

      const wrapper = element.closest("[aria-haspopup='listbox']");

      return wrapper?.querySelector("input") === element;
    })
    .catch(() => false);

  if (selectLike) {
    if (await chooseFromCombobox(scope.page, field, value)) {
      return true;
    }

    if (await openComboboxPortal(scope.page, field)) {
      return (await clickComboboxOption(scope.page, field, value)) !== null;
    }

    return false;
  }

  const widget = await field.evaluate((element) => ({
    tag: element.tagName.toLowerCase(),
    type: element instanceof HTMLInputElement ? element.type : "",
  }));

  if (
    widget.tag === "input" &&
    widget.type !== "checkbox" &&
    widget.type !== "file" &&
    (await hasSeparateCountryCombobox(field))
  ) {
    await primePhoneCountry(scope, field);
  }

  if (widget.tag === "textarea") {
    return fillControlledField(scope.page, field, value);
  }

  if (widget.tag === "select") {
    return selectMatchingOption(field, value);
  }

  if (widget.type === "checkbox") {
    const positive =
      norm(value) !== "" && norm(value) !== "false" && norm(value) !== "no";

    try {
      await field.setChecked(positive);
    } catch {
      // A styled checkbox is often covered by its own label; its input still takes a programmatic click.
      await field
        .evaluate((element, next) => {
          if (element instanceof HTMLInputElement && element.checked !== next) {
            element.click();
          }
        }, positive)
        .catch(() => undefined);
    }

    return await field
      .isChecked()
      .then((checked) => checked === positive)
      .catch(() => false);
  }

  if (widget.type === "radio") {
    const options = scope.root.locator(`input[name="${cssValue(id)}"]`);

    const labels = await options.evaluateAll((elements) =>
      elements.map((element) =>
        (
          element.closest("label")?.textContent ??
          element.getAttribute("value") ??
          ""
        ).trim(),
      ),
    );

    const index = matchedIndex(
      labels.map((label) => norm(label)),
      norm(value),
    );

    if (index < 0) {
      return false;
    }

    try {
      await options.nth(index).check();
    } catch {
      await options
        .nth(index)
        .check({ force: true })
        .catch(() => undefined);
      await options
        .nth(index)
        .evaluate((element) => {
          if (element instanceof HTMLInputElement && !element.checked) {
            element.click();
          }
        })
        .catch(() => undefined);
    }

    return await options
      .nth(index)
      .isChecked()
      .catch(() => false);
  }

  if (widget.tag === "input" && FILLABLE_INPUT_TYPES.has(widget.type)) {
    return fillControlledField(scope.page, field, value);
  }

  return false;
}

/** How long the filler waits for a board to take a file before judging the upload (§10.2). */
export const UPLOAD_ACK_MS = 60_000;

/** How long an attached file counts as sent while the board shows no progress and no error. */
const UPLOAD_ATTACHED_GRACE_MS = 2000;

type UploadOutcome = "ack" | "attached" | "error";

/**
 * Waits until the board has the file, refused it, or stopped showing progress.
 *
 * A board acknowledges an upload by replacing its file input with the file's name; a board that cannot store
 * the file writes an error beside it (the live Databricks board does this). Claiming success the moment the
 * input holds the file is what made a real form look complete while its resume had not arrived.
 *
 * The handle is taken before the file is set because a board removes the input once it has the file, and a
 * locator can no longer find it then.
 *
 * @param scope The one verified form.
 * @param handle The file input, taken before the file is set.
 * @param fieldId The control's id, used to find the widget again after a re-render.
 * @param fileName The name the board should show.
 * @returns How the board answered.
 */
async function waitForUpload(
  scope: FormScope,
  handle: ElementHandle,
  fieldId: string,
  fileName: string,
): Promise<UploadOutcome> {
  return await scope.page.evaluate(
    async ({ element, groupId, options }) => {
      const field: HTMLInputElement =
        element instanceof HTMLInputElement
          ? element
          : document.createElement("input");

      const findWrapper = () => {
        if (field.isConnected) {
          return (
            field.closest(
              "[role='group'], .field-wrapper, .crc-form-row, [data-controller*='upload'], [class*='upload']",
            ) ?? field.parentElement
          );
        }

        const group = document.querySelector(
          `[role='group'][aria-labelledby="${CSS.escape(groupId)}"]`,
        );

        return group?.parentElement ?? group;
      };

      const errorText = () => {
        const nodes = findWrapper()?.querySelectorAll(
          ".helper-text--error, .upload-label--error",
        );

        return [...(nodes ?? [])]
          .flatMap((node) => {
            const text = node.textContent.trim();

            return text === "" ? [] : [text];
          })
          .join(" ");
      };

      const shownName = () =>
        (findWrapper()?.textContent ?? "").includes(options.fileName);

      // Some boards (Teamtailor's Dropzone) remove the upload input once the file lands and show its name
      // elsewhere on the page. The approved filename is unique, so seeing it anywhere proves the board took it.
      const pageShowsName = () =>
        document.body.textContent.includes(options.fileName);

      const busy = () =>
        findWrapper()?.querySelector("[class*='progressbar']") !== null;

      const started = Date.now();

      const poll = async (): Promise<"ack" | "attached" | "error"> => {
        if (errorText() !== "") {
          return "error";
        }

        if (shownName() || pageShowsName()) {
          return "ack";
        }

        const elapsed = Date.now() - started;

        if (elapsed >= options.timeoutMs) {
          return pageShowsName() || field.isConnected ? "attached" : "error";
        }

        if (
          !busy() &&
          elapsed >= options.graceMs &&
          field.isConnected &&
          (field.files?.length ?? 0) > 0
        ) {
          return "attached";
        }

        await new Promise((resolve) => {
          setTimeout(resolve, 100);
        });

        return await poll();
      };

      return await poll();
    },
    {
      element: handle,
      groupId: `upload-label-${fieldId}`,
      options: {
        fileName,
        graceMs: UPLOAD_ATTACHED_GRACE_MS,
        timeoutMs: UPLOAD_ACK_MS,
      },
    },
  );
}

/**
 * Uploads one approved file and waits for the board's answer.
 *
 * @param scope The one verified form.
 * @param fieldId The file control.
 * @param file The approved file.
 * @returns True only when the board has the file or still holds it on the input.
 */
export async function uploadFile(
  scope: FormScope,
  fieldId: string,
  file: { name: string; mimeType: string; bytes: Uint8Array<ArrayBuffer> },
) {
  const input = fieldById(scope, fieldId);

  if (
    (await input.count()) === 0 ||
    (await input.getAttribute("type")) !== "file"
  ) {
    return false;
  }

  // Taken before the file is set: a board removes the input once it has the file.
  const handle = await input.elementHandle();

  try {
    await input.setInputFiles({
      buffer: Buffer.from(file.bytes),
      mimeType: file.mimeType,
      name: file.name,
    });
  } catch {
    return false;
  }

  return (await waitForUpload(scope, handle, fieldId, file.name)) !== "error";
}

export async function readConfirmation(
  page: Page,
  confirmationPath: string = CONFIRMATION_URL_PATH,
) {
  try {
    await page.waitForFunction(
      ({ sources, path }) =>
        globalThis.location.pathname.endsWith(path) ||
        (document.querySelector(
          "form#application-form, form#application_form",
        ) === null &&
          sources.some((source) =>
            new RegExp(source, "iu").test(document.body.textContent),
          )),
      { path: confirmationPath, sources: CONFIRMATION_SOURCES },
      { timeout: CONFIRMATION_WAIT_MS },
    );
  } catch {
    return false;
  }

  return true;
}
