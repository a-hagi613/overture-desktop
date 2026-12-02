import type { AdapterField, AtsAdapter } from "../index.ts";
import type { PortalFillContext } from "../portal/adapter.ts";

import { createPortalAdapter } from "../portal/adapter.ts";
import { fillControlledField } from "../greenhouse/forms/widgets.ts";
import { GEM_FORM_SELECTOR, openGemForm } from "./reader.ts";

/**
 * The Gem adapter (`docs/SPEC.md` §7.3, §10.2–§10.5).
 *
 * Ported from Overture `0f52307d:src/server/dispatch/ats/gem.ts`, re-recorded from the current live form: the job
 * page opens the guest application in a modal, and the fields carry no name or id — their labels are spans inside
 * each field wrapper, and the two uploads are hidden inputs. A page with a second form fails closed. HTTP cannot
 * see the form, so `reader.ts` reads it from the live page; the rest comes from the shared hosted-form adapter,
 * with this family's label-based write and upload slot.
 */

export { GEM_FORM_SELECTOR, GEM_HTTP_READ } from "./reader.ts";

/**
 * The field wrapper a live Gem label belongs to.
 * @param context The live form and its page.
 * @param label The question text the board printed.
 * @returns The locator for that field's control, or an empty locator when no wrapper matches.
 */
function controlFor(context: PortalFillContext, label: string) {
  const printed = context.scope.root.getByText(label, { exact: false }).first();

  return printed
    .locator("xpath=ancestor::div[contains(@class,'flex-')][1]")
    .locator("input, textarea, select")
    .first();
}

/**
 * Writes one answer into Gem's name-less field by the label the board prints.
 *
 * @param context The live form and the plan being written.
 * @param field The approved field.
 * @param value The answer to write.
 * @returns True when the control took the answer, or null for the shared filler's own widgets.
 */
async function fillGemField(
  context: PortalFillContext,
  field: AdapterField,
  value: string,
) {
  if (
    field.fieldType === "file" ||
    field.fieldType === "select" ||
    field.fieldType === "multiselect" ||
    field.fieldType === "radio" ||
    field.fieldType === "checkbox"
  ) {
    return null;
  }

  const control = controlFor(context, field.label);

  if ((await control.count()) === 0) {
    return null;
  }

  if ((await control.getAttribute("type")) === "file") {
    return null;
  }

  await fillControlledField(context.page, control, value);

  return true;
}

/** The Gem adapter registered in `engine/src/ats/index.ts`. */
export const gemAdapter: AtsAdapter = createPortalAdapter({
  ats: "gem",
  fillField: fillGemField,
  formSelector: GEM_FORM_SELECTOR,
  prepare: openGemForm,
  resumeLocator:
    "xpath=.//div[contains(@class,'flex-')][.//span[contains(@class,'bodyImportant-')][normalize-space(text())='Resume']]//input[@type='file']",
});
