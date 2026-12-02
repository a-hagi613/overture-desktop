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
  const group = scope.root
    .locator(YES_NO_GROUP)
    .filter({ has: scope.page.locator(`input[name="${fieldName}"]`) })
    .first();

  if ((await group.count()) === 0) {
    return null;
  }

  const options = group.locator(YES_NO_OPTION);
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

const ashbyConfig: PortalAdapterConfig = {
  applyUrl: ashbyApplyUrl,
  ats: "ashby",
  fillField: async ({ scope }, field, value) =>
    field.fieldType === "radio" && field.fieldName !== null
      ? await pressYesNoOption(scope, field.fieldName, value)
      : null,
  formSelector: ASHBY_FORM_SELECTOR,
  resume: {
    fieldName: RESUME_FIELD,
    label: "Resume",
    pattern: /resume|cv|curriculum/iu,
  },
};

/** The Ashby adapter registered in `engine/src/ats/index.ts`. */
export const ashbyAdapter = createPortalAdapter(ashbyConfig);
