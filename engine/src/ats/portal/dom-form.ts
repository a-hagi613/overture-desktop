import type { Page } from "playwright-core";

import type { QuestionFieldType } from "../greenhouse/forms/types.ts";
import type { PortalQuestion } from "./html-form.ts";

/**
 * Reads a board's application form from the live DOM, for a board whose form exists only after its JavaScript runs
 * (`docs/SPEC.md` §8 step 2: a browser read only when HTTP cannot see the form).
 *
 * Ported from Overture `0f52307d:src/server/dispatch/ats/browser-form.ts` (`readFormQuestions`). Rippling and Gem
 * render their forms client-side, so their readers call this; the parse still fails closed when the page has no
 * single application form or no labelled control.
 */

const FIELD_TYPES: readonly (readonly [string, QuestionFieldType])[] = [
  ["text", "text"],
  ["email", "email"],
  ["tel", "phone"],
  ["url", "url"],
  ["number", "number"],
  ["date", "date"],
  ["file", "file"],
];

/**
 * Reads the controls of one application form from the rendered page.
 *
 * @param page The page the driver opened.
 * @param selector The board's one application form selector.
 * @returns The form's questions, in page order; empty when the page has no single form.
 */
export async function readPortalFormQuestions(
  page: Page,
  selector: string,
): Promise<PortalQuestion[]> {
  return page.evaluate<
    PortalQuestion[],
    {
      fieldTypes: readonly (readonly [string, QuestionFieldType])[];
      selector: string;
    }
  >(
    (input) => {
      const types = new Map(
        input.fieldTypes.map(([type, kind]) => [type, kind]),
      );

      const roots = [...document.querySelectorAll(input.selector)];

      if (roots.length !== 1) {
        return [];
      }

      const [root] = roots;

      if (root === undefined) {
        return [];
      }

      const dom = {
        clean(raw: string) {
          return raw.replaceAll(/[*✱]/gu, "").replaceAll(/\s+/gu, " ").trim();
        },
      };

      const labelFor = (element: Element) => {
        const ariaLabel = element.getAttribute("aria-label");

        if (ariaLabel !== null && ariaLabel.trim() !== "") {
          return dom.clean(ariaLabel);
        }

        const id = element.getAttribute("id");

        if (id !== null && id !== "") {
          const label = root.querySelector(`label[for="${CSS.escape(id)}"]`);

          if (label !== null) {
            return dom.clean(label.textContent);
          }
        }

        const placeholder = element.getAttribute("placeholder");

        if (placeholder !== null && placeholder.trim() !== "") {
          return dom.clean(placeholder);
        }

        const legend = element.closest("fieldset")?.querySelector("legend");

        if (legend !== null && legend !== undefined) {
          return dom.clean(legend.textContent);
        }

        const field = element.closest(
          "[class*='form-field'], [class*='field'], [class*='question']",
        );

        const fieldLabel = field?.querySelector(
          "label, legend, [class*='question-title']",
        );

        if (fieldLabel !== null && fieldLabel !== undefined) {
          return dom.clean(fieldLabel.textContent);
        }

        const wrapping = element.closest("label");

        return wrapping === null ? "" : dom.clean(wrapping.textContent);
      };

      const groupLabelFor = (element: Element) => {
        const fieldset = element.closest("fieldset");

        if (fieldset === null || !root.contains(fieldset)) {
          return "";
        }

        const legend = fieldset.querySelector("legend");

        return legend === null ? "" : dom.clean(legend.textContent);
      };

      const optionLabelFor = (element: Element) => {
        const wrapping = element.closest("label");

        if (wrapping !== null) {
          return dom.clean(wrapping.textContent);
        }

        const id = element.getAttribute("id");

        if (id !== null && id !== "") {
          const label = root.querySelector(`label[for="${CSS.escape(id)}"]`);

          if (label !== null) {
            return dom.clean(label.textContent);
          }
        }

        return element.getAttribute("value") ?? "";
      };

      const questions: PortalQuestion[] = [];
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
              option.value === "" ? [] : [dom.clean(option.textContent)],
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
            fieldType: boxes.length > 1 ? "multiselect" : "checkbox",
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
