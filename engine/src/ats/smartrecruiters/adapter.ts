/**
 * The SmartRecruiters filler, verifier and confirmation signal (`docs/SPEC.md` §10.2–§10.5).
 *
 * A live posting applies through the oneclick app: an Angular page with design-system custom elements, open
 * shadow roots and no `<form>`. The reader and this adapter therefore use Playwright locators, which pierce the
 * shadow roots, instead of the shared light-DOM parser. Only approved answers are written, the resume upload goes
 * through the page's own dropzone input, and Submit stays the executor's click.
 */

import type { Locator, Page } from "playwright-core";

import type {
  AtsAdapter,
  AdapterField,
  AdapterFillReport,
  AdapterPlan,
  AdapterProblem,
  AdapterVerification,
} from "../index.ts";
import { detectCaptcha } from "../greenhouse/captcha.ts";
import { fillField, norm } from "../greenhouse/forms/engine.ts";
import { fillControlledField } from "../greenhouse/forms/widgets.ts";
import {
  fillPortalForm,
  readPortalConfirmation,
  verifyPortalForm,
} from "../portal/adapter.ts";
import type { PortalAdapterConfig } from "../portal/adapter.ts";
import {
  openSmartRecruitersForm,
  SMART_RECRUITERS_FORM_SELECTOR,
} from "./reader.ts";

/**
 * The CSS id selector for one planned field.
 *
 * @param id The field's control id.
 * @returns An attribute selector that matches the native control.
 */
const idSelector = (id: string) =>
  `[id="${id.replaceAll(/["\\]/gu, String.raw`\$&`)}"]`;

const isFile = (field: AdapterField) => field.fieldType === "file";

const blank = (field: AdapterField) =>
  field.answer === null || norm(field.answer) === "";

const digits = (value: string) => value.replaceAll(/\D+/gu, "");

/** The server-rendered SmartRecruiters form still used by older boards and the fixture suite. */
const LEGACY_SELECTOR =
  "form#application-form, form[data-testid='application-form']";

const legacyConfig: PortalAdapterConfig = {
  ats: "smartrecruiters",
  formSelector: LEGACY_SELECTOR,
  resume: {
    fieldName: "resume",
    label: "Resume",
    pattern: /resume|cv|curriculum/iu,
  },
};

/**
 * Writes one approved answer. The phone widget owns a dial-code dropdown the shared filler would try to open first,
 * so the native input is written directly; every other kind goes through the shared filler.
 *
 * @param page The live oneclick page.
 * @param scope The oneclick form root.
 * @param field The approved field.
 * @returns True when the control reads back a value.
 */
async function writeField(
  page: Page,
  scope: { page: Page; root: Locator },
  field: AdapterField,
): Promise<boolean> {
  const answer = field.answer ?? "";
  const id = field.fieldName ?? field.label;

  if (field.fieldType === "phone") {
    const control = page.locator(`input${idSelector(id)}`).first();

    if ((await control.count()) === 0) {
      return false;
    }

    await control.fill(answer).catch(() => undefined);

    return digits(await control.inputValue().catch(() => "")) !== "";
  }

  const control = page.locator(`input${idSelector(id)}`).first();

  if ((await control.count()) > 0) {
    const autocomplete = await control
      .evaluate((element) => {
        const root = element.getRootNode();
        const host = root instanceof ShadowRoot ? root.host : element;

        return host.closest("spl-autocomplete") !== null;
      })
      .catch(() => false);

    if (autocomplete) {
      return await fillControlledField(page, control, answer);
    }
  }

  return await fillField(scope, id, answer);
}

/**
 * Fills the oneclick form with the approved plan.
 *
 * @param page The posting page the driver opened.
 * @param plan The approved answers and resume.
 * @returns The fill report; `formFound` is false when the oneclick app never appeared.
 */
export async function fillSmartRecruitersForm(
  page: Page,
  plan: AdapterPlan,
): Promise<AdapterFillReport> {
  if (!(await openSmartRecruitersForm(page))) {
    return { failures: [], filled: 0, formFound: false, skipped: 0 };
  }

  if ((await page.locator("oc-oneclick-form").count()) === 0) {
    return await fillPortalForm(page, plan, legacyConfig);
  }

  const scope = {
    page,
    root: page.locator(SMART_RECRUITERS_FORM_SELECTOR).first(),
  };

  const failures: AdapterField[] = [];
  let filled = 0;
  let skipped = 0;

  if (plan.resume !== null) {
    const input = page
      .locator("spl-dropzone")
      .last()
      .locator("input[type='file']")
      .first();

    const fallback = page.locator("input[type='file']").last();

    const target = (await input.count()) > 0 ? input : fallback;

    if ((await target.count()) === 0) {
      failures.push({
        answer: null,
        fieldName: "resume",
        fieldType: "file",
        label: "Resume",
        options: [],
        required: true,
      });
    } else {
      await target
        .setInputFiles({
          buffer: Buffer.from(plan.resume.bytes),
          mimeType: "application/pdf",
          name: plan.resume.filename,
        })
        .catch(() => undefined);
      filled += 1;
    }
  }

  const fillFrom = async (index: number): Promise<void> => {
    const field = plan.fields[index];

    if (field === undefined) {
      return;
    }

    if (isFile(field)) {
      await fillFrom(index + 1);

      return;
    }

    if (blank(field)) {
      if (field.required) {
        failures.push(field);
      } else {
        skipped += 1;
      }

      await fillFrom(index + 1);

      return;
    }

    const written = await writeField(page, scope, field);

    if (written) {
      filled += 1;
    } else {
      failures.push(field);
    }

    await fillFrom(index + 1);
  };

  await fillFrom(0);

  return {
    failures: failures.map((field) => ({
      fieldName: field.fieldName,
      fieldType: field.fieldType,
      label: field.label,
    })),
    filled,
    formFound: true,
    skipped,
  };
}

/**
 * Re-reads the filled oneclick controls and diffs them against the approved plan (`§10.4`).
 *
 * @param page The filled page.
 * @param plan The approved answers.
 * @returns The verdict plus the captcha signal.
 */
export async function verifySmartRecruitersForm(
  page: Page,
  plan: AdapterPlan,
): Promise<AdapterVerification> {
  if ((await page.locator("oc-oneclick-form").count()) === 0) {
    return await verifyPortalForm(page, plan, legacyConfig);
  }

  const captcha = await detectCaptcha(page);

  const fields = plan.fields.filter(
    (field) => !isFile(field) && field.fieldName !== null,
  );

  const found = await Promise.all(
    fields.map(async (field): Promise<AdapterProblem[]> => {
      const name = field.fieldName ?? "";

      const control = page
        .locator(
          `input${idSelector(name)}, select${idSelector(name)}, textarea${idSelector(name)}`,
        )
        .first();

      if ((await control.count()) === 0) {
        return field.required && !blank(field)
          ? [
              {
                answer: field.answer,
                fieldName: field.fieldName,
                fieldType: field.fieldType,
                kind: "field_missing" as const,
                label: field.label,
                options: [...field.options],
                unexpected: false,
              },
            ]
          : [];
      }

      if (blank(field)) {
        return [];
      }

      const live = await control
        .evaluate((element) => {
          if (
            element instanceof HTMLInputElement &&
            element.type === "checkbox"
          ) {
            return element.checked ? "true" : "false";
          }

          if (element instanceof HTMLSelectElement) {
            return (
              element.selectedOptions[0]?.textContent.trim() ?? element.value
            );
          }

          return element instanceof HTMLInputElement ||
            element instanceof HTMLTextAreaElement
            ? element.value
            : "";
        })
        .catch(() => null);

      if (live === null) {
        return [
          {
            answer: field.answer,
            fieldName: field.fieldName,
            fieldType: field.fieldType,
            kind: "field_missing" as const,
            label: field.label,
            options: [...field.options],
            unexpected: false,
          },
        ];
      }

      const autocomplete = await control
        .evaluate((element) => {
          const root = element.getRootNode();
          let node: Element = root instanceof ShadowRoot ? root.host : element;

          for (let depth = 0; depth < 6; depth += 1) {
            const shadow = node.getRootNode();

            if (shadow instanceof ShadowRoot) {
              node = shadow.host;

              continue;
            }

            const parent: Element | null = node.parentElement;

            if (parent === null) {
              return "";
            }

            node = parent;

            if (node.tagName.toLowerCase() === "spl-autocomplete") {
              return node.textContent;
            }
          }

          return "";
        })
        .catch(() => "");

      const answer = field.answer ?? "";

      const matches =
        field.fieldType === "phone"
          ? digits(live) === digits(answer)
          : norm(live).startsWith(norm(answer)) ||
            (autocomplete !== "" &&
              norm(autocomplete).includes(norm(answer))) ||
            norm(live) === norm(answer);

      return matches
        ? []
        : [
            {
              answer: field.answer,
              fieldName: field.fieldName,
              fieldType: field.fieldType,
              kind: "value_mismatch" as const,
              label: field.label,
              options: [...field.options],
              unexpected: false,
            },
          ];
    }),
  );

  const problems = found.flat();

  if (
    plan.resume !== null &&
    !(await resumeShownOnPage(page, plan.resume.filename))
  ) {
    const dropzone = page
      .locator("spl-dropzone")
      .last()
      .locator("input[type='file']")
      .first();

    const liveFile =
      (await dropzone.count()) > 0
        ? await dropzone
            .evaluate((element) => {
              if (!(element instanceof HTMLInputElement)) {
                return null;
              }

              const file = element.files?.[0];

              return file === undefined
                ? null
                : { name: file.name, size: file.size };
            })
            .catch(() => null)
        : null;

    if (
      liveFile === null ||
      liveFile.name !== plan.resume.filename ||
      liveFile.size !== plan.resume.bytes.byteLength
    ) {
      problems.push({
        answer: plan.resume.filename,
        fieldName: "resume",
        fieldType: "file",
        kind: "file_mismatch",
        label: "Resume",
        options: [],
        unexpected: false,
      });
    }
  }

  return {
    captcha,
    outcome: problems.length === 0 ? "ok" : "form_changed",
    problems,
  };
}

/**
 * Whether the live page shows the attached resume after its input is cleared.
 *
 * @param page The filled page.
 * @param filename The approved resume's filename.
 * @returns True when the page carries the file name.
 */
async function resumeShownOnPage(page: Page, filename: string) {
  try {
    return (await page.getByText(filename, { exact: false }).count()) > 0;
  } catch {
    return false;
  }
}

/** The SmartRecruiters adapter registered in `engine/src/ats/index.ts`. */
export const smartRecruitersAdapter: AtsAdapter = {
  ats: "smartrecruiters",
  captcha: detectCaptcha,
  confirmation: async (page, jobUrl) =>
    await readPortalConfirmation(page, jobUrl, {
      ats: "smartrecruiters",
      formSelector: SMART_RECRUITERS_FORM_SELECTOR,
    }),
  fill: fillSmartRecruitersForm,
  formSelector: SMART_RECRUITERS_FORM_SELECTOR,
  verify: verifySmartRecruitersForm,
};
