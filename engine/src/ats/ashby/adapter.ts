import type { FormScope } from "../greenhouse/forms/engine.ts";

import { norm } from "../greenhouse/forms/engine.ts";
import type { PortalAdapterConfig } from "../portal/adapter.ts";
import { createPortalAdapter } from "../portal/adapter.ts";
import { ashbyApplyUrl } from "./reader.ts";

/**
 * The Ashby filler, verifier and confirmation signal (`docs/SPEC.md` §10.2–§10.5).
 *
 * Ported from Overture `0f52307d:src/server/dispatch/ats/ashby.ts`: Ashby renders its form inside
 * `.ashby-job-posting-right-pane`, its yes/no questions are button pairs over a hidden checkbox, and a
 * successful send replaces the form with its thank-you copy.
 */

export const ASHBY_FORM_SELECTOR = ".ashby-job-posting-right-pane";

const RESUME_FIELD = "_systemfield_resume";

const YES_NO_GROUP = "[class*='ashby-application-form-input-yesno']";
const YES_NO_OPTION = "button.ashby-application-form-input-yesno-option";

async function pressYesNoOption(
  scope: FormScope,
  fieldName: string,
  value: string,
) {
  const entry = scope.root
    .locator(`[data-field-path="${cssValue(fieldName)}"]`)
    .first();

  let options = entry.locator(`${YES_NO_GROUP} ${YES_NO_OPTION}`);

  if ((await entry.count()) === 0 || (await options.count()) === 0) {
    // Older Ashby layouts did not put the field path on the entry; the group still carries the input's name.
    const group = scope.root
      .locator(YES_NO_GROUP)
      .filter({ has: scope.page.locator(`input[name="${fieldName}"]`) })
      .first();

    if ((await group.count()) === 0) {
      return null;
    }

    options = group.locator(YES_NO_OPTION);
  }

  const labels = await options.allInnerTexts();
  const index = labels.findIndex((label) => norm(label) === norm(value));

  if (index === -1) {
    return false;
  }

  const option = options.nth(index);

  if ((await option.getAttribute("aria-pressed")) !== "true") {
    await option.click();
  }

  return (await option.getAttribute("aria-pressed")) === "true";
}

const LOCATION_INPUT = "input.ashby-application-form-input-autocomplete";

const cssValue = (raw: string) => raw.replaceAll(/["\\]/gu, String.raw`\\$&`);

/**
 * The location autocomplete inside one field entry.
 *
 * @param scope The verified pane.
 * @param fieldName The Ashby field path.
 * @returns The input locator, or null when the field is not a location.
 */
async function locationInput(scope: FormScope, fieldName: string | null) {
  if (fieldName === null || fieldName === "") {
    return null;
  }

  const input = scope.root
    .locator(`[data-field-path="${cssValue(fieldName)}"] ${LOCATION_INPUT}`)
    .first();

  return (await input.count()) === 0 ? null : input;
}

/**
 * Writes one location answer into Ashby's autocomplete and commits its first real suggestion.
 *
 * The widget normalises "Ottawa" to "Ottawa, Ontario, Canada" when a suggestion is picked, so the plan's value
 * is what is typed; the committed label is what the verifier reads back.
 *
 * @param scope The verified pane.
 * @param field The approved field.
 * @param value The approved answer.
 * @returns True when the widget committed a suggestion.
 */
async function fillLocation(
  scope: FormScope,
  field: { fieldName: string | null },
  value: string,
) {
  const input = await locationInput(scope, field.fieldName);

  if (input === null) {
    return false;
  }

  try {
    await input.click({ timeout: 5000 });
    await input.fill(value, { timeout: 5000 });
  } catch {
    return false;
  }

  const firstWord = value.split(/\s+/u)[0] ?? "";

  const option = scope.page
    .locator("[role='option']")
    .filter({ hasText: firstWord })
    .first();

  try {
    await option.waitFor({ state: "visible", timeout: 8000 });
    await option.click({ timeout: 5000 });
  } catch {
    return false;
  }

  return (await input.inputValue().catch(() => "")) !== "";
}

const ashbyConfig: PortalAdapterConfig = {
  applyUrl: ashbyApplyUrl,
  ats: "ashby",
  fillField: async ({ scope }, field, value) => {
    if (field.fieldType === "radio" && field.fieldName !== null) {
      return await pressYesNoOption(scope, field.fieldName, value);
    }

    if ((await locationInput(scope, field.fieldName)) !== null) {
      return await fillLocation(scope, field, value);
    }

    return null;
  },
  liveAnswer: async (page, field) =>
    (await locationInput(
      { page, root: page.locator(ASHBY_FORM_SELECTOR) },
      field.fieldName,
    )) === null
      ? null
      : await page
          .locator(
            `[data-field-path="${cssValue(field.fieldName ?? "")}"] ${LOCATION_INPUT}`,
          )
          .first()
          .inputValue()
          .catch(() => null),
  formSelector: ASHBY_FORM_SELECTOR,
  resume: {
    fieldName: RESUME_FIELD,
    label: "Resume",
    pattern: /resume|cv|curriculum/iu,
  },
};

/** The Ashby adapter registered in `engine/src/ats/index.ts`. */
export const ashbyAdapter = createPortalAdapter(ashbyConfig);
