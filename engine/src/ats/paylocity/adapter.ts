/**
 * The Paylocity adapter (`docs/SPEC.md` §7.3, bundle D).
 *
 * Ported from Overture `0f52307d:src/server/dispatch/ats/paylocity.ts`: the Apply page carries the one
 * application form, filled through the shared hosted-form adapter. An employer that requires a candidate account
 * shows a sign-in page instead, which the form selector never matches, so nothing is filled. Reading the form
 * over HTTP happens in `reader.ts`.
 */

import type { Locator, Page } from "playwright-core";

import type { AdapterField, AtsAdapter } from "../index.ts";
import type { PortalFillContext } from "../portal/adapter.ts";
import { createPortalAdapter } from "../portal/adapter.ts";
import { naturalPause } from "../../browser/humanize.ts";

import { PAYLOCITY_FORM_SELECTOR, paylocityApplyUrl } from "./reader.ts";

export {
  PAYLOCITY_FORM_SELECTOR,
  paylocityApplyUrl,
  readPaylocityFormHtml,
} from "./reader.ts";

/**
 * Escapes the characters a regular expression reads as syntax.
 * @param text The option label to match exactly.
 * @returns The text with its regular-expression metacharacters escaped.
 */
function escapeRegExp(text: string) {
  return text.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`);
}

/**
 * Dismisses Paylocity's "Apply with resume" prompt, which opens over the form and swallows clicks on the
 * country widget. The board closes it when a resume is attached, so the approved resume goes into the prompt's
 * own upload control; nothing is submitted and no other file is used.
 *
 * @param context The live form, its plan and the resume.
 */
async function dismissResumePrompt(context: PortalFillContext) {
  const { page, plan } = context;
  const prompt = page.locator("#forceUploadResumeModal");

  if (
    plan.resume === null ||
    (await prompt.count()) === 0 ||
    !(await prompt.isVisible().catch(() => false))
  ) {
    return;
  }

  const upload = page.locator("#btn-forceResume");

  if ((await upload.count()) > 0) {
    await upload
      .setInputFiles({
        buffer: Buffer.from(plan.resume.bytes),
        mimeType: "application/pdf",
        name: plan.resume.filename,
      })
      .catch(() => undefined);
    await page.waitForTimeout(700);
  }
}

/**
 * One attempt at opening Paylocity's option list and choosing the approved value.
 * @param page The apply page.
 * @param wrapper The widget's own wrapper.
 * @param control Its search input.
 * @param id The control's id, which also names its list.
 * @param value The approved option label.
 * @returns True when the widget shows the approved value.
 */
async function chooseInputSelectValue(
  page: Page,
  wrapper: Locator,
  control: Locator,
  id: string,
  value: string,
) {
  // The widget's own chevron opens the list; typing opens it too, so a blocked click is not fatal.
  await wrapper
    .locator("[aria-label='expand']")
    .first()
    .click({ timeout: 2000 })
    .catch(() => undefined);

  await control.focus({ timeout: 2000 }).catch(() => undefined);
  await page.keyboard.press("ControlOrMeta+A").catch(() => undefined);
  await page.keyboard.press("Backspace").catch(() => undefined);
  await page.keyboard.type(value, { delay: 45 }).catch(() => undefined);
  await page.waitForTimeout(300);

  const row = page
    .locator(`[id="${id}-dropdown-list-container"] [role='listitem']`)
    .filter({ hasText: new RegExp(`^${escapeRegExp(value)}$`, "u") })
    .first();

  if ((await row.count()) > 0) {
    await row.click({ timeout: 3000 }).catch(() => undefined);
  }

  await naturalPause(page);
  await page.keyboard.press("Tab").catch(() => undefined);

  const shown = await wrapper
    .locator(".input-select-input-single-value")
    .first()
    .textContent()
    .catch(() => null);

  return (shown ?? "").trim() === value;
}

/**
 * Paylocity's input-select widget (country, state): a search input whose options render as `role="listitem"`
 * rows inside a virtualised list, with the chosen label in its own node. The shared combobox filler knows
 * `role="option"`, so this writes the widget itself and reports failure for the plan to surface.
 *
 * @param context The live form, its plan and the field being written.
 * @param field The planned field, whose answer is the option to choose.
 * @returns True when the widget shows the approved value; null leaves the field to the shared filler.
 */
async function fillInputSelect(
  context: PortalFillContext,
  field: AdapterField,
) {
  const { page, scope } = context;
  const id = field.fieldName ?? "";
  const value = (field.answer ?? "").trim();

  if (id === "" || value === "") {
    return null;
  }

  const control = scope.root.locator(`input[id="${id}"]`).first();

  if ((await control.count()) === 0) {
    return null;
  }

  const isInputSelect = await control
    .evaluate(
      (element) =>
        element.getAttribute("aria-autocomplete") === "list" &&
        element.closest(
          ".pcty-input-select-full-container, [class*='input-select']",
        ) !== null,
    )
    .catch(() => false);

  if (!isInputSelect) {
    return null;
  }

  const wrapper = scope.root.locator(`[id="${id}-select-wrapper"]`).first();

  await dismissResumePrompt(context);

  if (await chooseInputSelectValue(page, wrapper, control, id, value)) {
    return true;
  }

  // The prompt can open again while the form settles; a second attempt after closing it keeps the value.
  await dismissResumePrompt(context);

  return await chooseInputSelectValue(page, wrapper, control, id, value);
}

/** The Paylocity adapter registered in `engine/src/ats/index.ts`. */
export const paylocityAdapter: AtsAdapter = createPortalAdapter({
  applyUrl: paylocityApplyUrl,
  ats: "paylocity",
  fillField: async (context, field) => await fillInputSelect(context, field),
  formSelector: PAYLOCITY_FORM_SELECTOR,
  resumeLocator: "#btn-resume",
  resumeShown: async (page, filename) => {
    const text = await page
      .locator("body")
      .textContent()
      .catch(() => null);

    return (text ?? "").includes(filename);
  },
});
