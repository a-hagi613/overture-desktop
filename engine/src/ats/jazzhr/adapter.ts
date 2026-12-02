import type { Page } from "playwright-core";

import type { AdapterField, AtsAdapter } from "../index.ts";
import type { FormScope } from "../greenhouse/forms/engine.ts";
import type { PortalFillContext } from "../portal/adapter.ts";

import { norm } from "../greenhouse/forms/engine.ts";
import { createPortalAdapter } from "../portal/adapter.ts";
import { JAZZHR_FORM_SELECTOR } from "./reader.ts";

/**
 * The JazzHR adapter (`docs/SPEC.md` §7.3, §10.2–§10.5).
 *
 * Ported from Overture `0f52307d:src/server/dispatch/ats/jazzhr.ts`. JazzHR's hosted apply page renders one
 * application form: two ids anchor the classic and the live layout, and the data-testid form covers the newer one.
 * The live page names its form `form_submit_new_resume`, and there is no bare `form` fallback, so a second form on
 * the page fails closed. Reading the form over HTTP happens in `reader.ts`; the rest comes from the shared
 * hosted-form adapter.
 */

export { JAZZHR_FORM_SELECTOR } from "./reader.ts";

/**
 * The live JazzHR form submits through an anchor rather than a button, so the board names it in addition to the
 * generic pair. The executor owns the submit click (P9); this adapter never uses it.
 */
export const JAZZHR_SUBMIT_SELECTOR =
  "#resumator-submit-resume, button[type='submit'], input[type='submit']";

const GROUP_NAME = /^resumator-questionnaire\[(?<id>\d+)\]$/u;

/**
 * The id half of a grouped JazzHR questionnaire control.
 *
 * @param fieldName The control name the reader emitted.
 * @returns The question id, or null when the name is not a grouped question.
 */
function questionId(fieldName: string | null) {
  return GROUP_NAME.exec(fieldName ?? "")?.groups?.["id"] ?? null;
}

/**
 * The one form-group that holds a JazzHR yes/no question's hidden value and its checkbox pair.
 *
 * @param scope The verified form.
 * @param fieldName The grouped question name.
 * @returns The group locator, or null when the question is not on the page.
 */
async function groupFor(scope: FormScope, fieldName: string | null) {
  const id = questionId(fieldName);

  if (id === null) {
    return null;
  }

  const hidden = scope.root
    .locator(
      `[data-test="resumator-questionnaire-q${id}"], input[type="hidden"][name="resumator-questionnaire[${id}]"]`,
    )
    .first();

  if ((await hidden.count()) === 0) {
    return null;
  }

  return {
    hidden,
    row: hidden.locator(
      "xpath=ancestor::div[contains(concat(' ', normalize-space(@class), ' '), ' form-group ')][1]",
    ),
  };
}

/**
 * Writes one yes/no answer into the checkbox pair the page actually submits.
 *
 * @param context The live form and the plan being written.
 * @param field The approved field.
 * @param value The approved answer.
 * @returns Null when the shared filler should handle the field, otherwise whether the pair took the answer.
 */
async function fillJazzhrGroup(
  context: PortalFillContext,
  field: AdapterField,
  value: string,
) {
  const group = await groupFor(context.scope, field.fieldName);

  if (group === null) {
    return null;
  }

  const escaped = value.replaceAll('"', String.raw`\"`);

  const box = group.row
    .locator(`input.resumator-questionnaire-checkbox[value="${escaped}"]`)
    .first();

  if ((await box.count()) === 0) {
    return false;
  }

  try {
    await box.check();
  } catch {
    await box
      .evaluate((element) => {
        if (element instanceof HTMLInputElement && !element.checked) {
          element.click();
        }
      })
      .catch(() => undefined);
  }

  const checked = await box.isChecked().catch(() => false);

  if (checked) {
    await group.hidden
      .evaluate((element, answer) => {
        if (element instanceof HTMLInputElement) {
          element.value = answer;
          element.dispatchEvent(new Event("input", { bubbles: true }));
          element.dispatchEvent(new Event("change", { bubbles: true }));
        }
      }, value)
      .catch(() => undefined);
  }

  return checked;
}

/**
 * The value a JazzHR yes/no group really holds, for the pre-submit diff.
 *
 * @param page The page the fill ran on.
 * @param field The planned field.
 * @returns The hidden or checked value, or null when this is not a grouped question.
 */
async function liveJazzhrAnswer(
  page: Page,
  field: { fieldName: string | null },
) {
  const id = questionId(field.fieldName);

  if (id === null) {
    return null;
  }

  const hidden = page
    .locator(
      `[data-test="resumator-questionnaire-q${id}"], input[type="hidden"][name="resumator-questionnaire[${id}]"]`,
    )
    .first();

  if ((await hidden.count()) === 0) {
    return null;
  }

  const stored = await hidden.inputValue().catch(() => "");

  if (norm(stored) !== "") {
    return stored;
  }

  const row = hidden.locator(
    "xpath=ancestor::div[contains(concat(' ', normalize-space(@class), ' '), ' form-group ')][1]",
  );

  return await row
    .locator("input.resumator-questionnaire-checkbox:checked")
    .first()
    .getAttribute("value")
    .catch(() => null);
}

const base = createPortalAdapter({
  ats: "jazzhr",
  fillField: fillJazzhrGroup,
  formSelector: JAZZHR_FORM_SELECTOR,
  liveAnswer: liveJazzhrAnswer,
});

/**
 * The JazzHR verifier: the shared diff plus the grouped yes/no controls the DOM parser cannot see.
 *
 * A grouped answer lives in a hidden value input and a checkbox pair, so the shared live-control read never sees
 * a control named `resumator-questionnaire[<id>]`. When the group really holds the approved answer, the shared
 * `field_missing` is not a difference; an unanswered required group stays a finding.
 */
export const jazzhrAdapter: AtsAdapter = {
  ...base,
  verify: async (page, plan) => {
    const verdict = await base.verify(page, plan);

    const checked = await Promise.all(
      verdict.problems.map(async (problem) => {
        if (
          problem.kind === "field_missing" &&
          questionId(problem.fieldName) !== null
        ) {
          if (problem.answer === null) {
            // The group exists but the plan never answered it: that is a missed question, not a form change.
            return {
              ...problem,
              kind: "unexpected_required" as const,
              unexpected: true,
            };
          }

          const live = await liveJazzhrAnswer(page, problem);

          if (live !== null && norm(live) === norm(problem.answer)) {
            return null;
          }
        }

        return problem;
      }),
    );

    const problems = checked.filter((problem) => problem !== null);

    return {
      ...verdict,
      outcome: problems.length === 0 ? "ok" : verdict.outcome,
      problems,
    };
  },
};
