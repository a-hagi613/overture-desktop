import type { Page } from "playwright-core";

import type { QuestionFieldType } from "../greenhouse/forms/types.ts";
import type { ReadFormQuestion } from "./questions.ts";

/**
 * The browser fallback reader (`docs/SPEC.md` §8 step 2): when HTTP cannot see the form, the driver reads the
 * same controls from the rendered DOM. Ported from Overture `0f52307d:src/server/dispatch/ats/hosted.ts`.
 *
 * The reader resolves exactly one root. A page with no matching form, or more than one, reads as empty so a
 * newsletter or duplicate form never contributes questions to an approved plan.
 */

const FIELD_TYPES: readonly [string, QuestionFieldType][] = [
  ["date", "date"],
  ["email", "email"],
  ["number", "number"],
  ["tel", "phone"],
  ["url", "url"],
];

/**
 * Reads the controls of one application form from the rendered page.
 *
 * @param page The page the browser opened.
 * @param selector The family's one application form selector.
 * @returns The controls, with their labels, kinds, options and required flags.
 */
export async function readDomFormQuestions(
  page: Page,
  selector: string,
): Promise<ReadFormQuestion[]> {
  return page.evaluate<
    ReadFormQuestion[],
    { fieldTypes: readonly [string, QuestionFieldType][]; selector: string }
  >(
    (input) => {
      const types = new Map(input.fieldTypes);
      const roots = [...document.querySelectorAll(input.selector)];

      if (roots.length !== 1) {
        return [];
      }

      const [root] = roots;

      if (root === undefined) {
        return [];
      }

      const labelFor = (element: Element) => {
        const ariaLabel = element.getAttribute("aria-label");

        if (ariaLabel !== null && ariaLabel.trim() !== "") {
          return ariaLabel
            .replaceAll(/[*✱]/gu, "")
            .replaceAll(/\s+/gu, " ")
            .trim();
        }

        const id = element.getAttribute("id");

        if (id !== null && id !== "") {
          const label = root.querySelector(`label[for="${CSS.escape(id)}"]`);

          if (label !== null) {
            return label.textContent
              .replaceAll(/[*✱]/gu, "")
              .replaceAll(/\s+/gu, " ")
              .trim();
          }
        }

        const placeholder = element.getAttribute("placeholder");

        if (placeholder !== null && placeholder.trim() !== "") {
          return placeholder
            .replaceAll(/[*✱]/gu, "")
            .replaceAll(/\s+/gu, " ")
            .trim();
        }

        const legend = element.closest("fieldset")?.querySelector("legend");

        if (legend !== null && legend !== undefined) {
          return legend.textContent
            .replaceAll(/[*✱]/gu, "")
            .replaceAll(/\s+/gu, " ")
            .trim();
        }

        const field = element.closest(
          "[class*='form-field'], [class*='field'], [class*='question']",
        );

        const fieldLabel = field?.querySelector(
          "label, legend, [class*='question-title']",
        );

        if (fieldLabel !== null && fieldLabel !== undefined) {
          return fieldLabel.textContent
            .replaceAll(/[*✱]/gu, "")
            .replaceAll(/\s+/gu, " ")
            .trim();
        }

        const wrapping = element.closest("label");

        return wrapping === null
          ? ""
          : wrapping.textContent
              .replaceAll(/[*✱]/gu, "")
              .replaceAll(/\s+/gu, " ")
              .trim();
      };

      const groupLabelFor = (element: Element) => {
        const fieldset = element.closest("fieldset");

        if (fieldset === null || !root.contains(fieldset)) {
          return "";
        }

        const legend = fieldset.querySelector("legend");

        return legend === null
          ? ""
          : legend.textContent
              .replaceAll(/[*✱]/gu, "")
              .replaceAll(/\s+/gu, " ")
              .trim();
      };

      const optionLabelFor = (element: Element) => {
        const wrapping = element.closest("label");

        if (wrapping !== null) {
          return wrapping.textContent
            .replaceAll(/[*✱]/gu, "")
            .replaceAll(/\s+/gu, " ")
            .trim();
        }

        const id = element.getAttribute("id");

        if (id !== null && id !== "") {
          const label = root.querySelector(`label[for="${CSS.escape(id)}"]`);

          if (label !== null) {
            return label.textContent
              .replaceAll(/[*✱]/gu, "")
              .replaceAll(/\s+/gu, " ")
              .trim();
          }
        }

        return element.getAttribute("value") ?? "";
      };

      const questions: ReadFormQuestion[] = [];
      const seen = new Set<string>();

      for (const element of root.querySelectorAll("input, select, textarea")) {
        const fieldName =
          element.getAttribute("name") ?? element.getAttribute("id") ?? "";

        if (
          fieldName === "" ||
          seen.has(fieldName) ||
          (element instanceof HTMLInputElement &&
            ["hidden", "submit", "button", "reset", "image"].includes(
              element.type,
            ))
        ) {
          continue;
        }

        seen.add(fieldName);

        const label = labelFor(element);

        if (label === "") {
          continue;
        }

        const required =
          element.hasAttribute("required") ||
          element.getAttribute("aria-required") === "true";

        if (element instanceof HTMLSelectElement) {
          questions.push({
            fieldName,
            fieldType: "select",
            label,
            options: [...element.options].flatMap((option) =>
              option.value === ""
                ? []
                : [
                    option.textContent
                      .replaceAll(/[*✱]/gu, "")
                      .replaceAll(/\s+/gu, " ")
                      .trim(),
                  ],
            ),
            required,
          });

          continue;
        }

        if (element instanceof HTMLTextAreaElement) {
          questions.push({
            fieldName,
            fieldType: "textarea",
            label,
            options: [],
            required,
          });

          continue;
        }

        const radios = [
          ...root.querySelectorAll<HTMLInputElement>(
            `input[type="radio"][name="${CSS.escape(fieldName)}"]`,
          ),
        ];

        if (radios.length > 0) {
          questions.push({
            fieldName,
            fieldType: "radio",
            label: groupLabelFor(element) || label,
            options: radios.map((radio) => optionLabelFor(radio)),
            required,
          });

          continue;
        }

        const boxes = [
          ...root.querySelectorAll<HTMLInputElement>(
            `input[type="checkbox"][name="${CSS.escape(fieldName)}"]`,
          ),
        ];

        if (boxes.length > 0) {
          questions.push({
            fieldName,
            fieldType: "multiselect",
            label: groupLabelFor(element) || label,
            options: boxes.map((box) => optionLabelFor(box)),
            required,
          });

          continue;
        }

        if (element instanceof HTMLInputElement) {
          questions.push({
            fieldName,
            fieldType: types.get(element.type) ?? "text",
            label,
            options: [],
            required,
          });
        }
      }

      return questions;
    },
    { fieldTypes: FIELD_TYPES, selector },
  );
}
