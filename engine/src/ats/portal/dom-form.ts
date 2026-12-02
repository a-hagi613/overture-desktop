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
 *
 * Newer boards build their fields from design-system components: the control has no `name` or `id`, its label is a
 * span inside the field wrapper, and the required marker is an asterisk in that label. Such a board declares its
 * field wrapper and label selector, and a control with no name or id is then named after its label.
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

/** How long a client-rendered board may take to show its form before the read gives up (`§8` step 2). */
export const RENDERED_FORM_APPEAR_MS = 15_000;

/** How a board marks one field when its controls carry no name or id. */
export interface PortalDomFieldBox {
  /** The wrapper around one field and its label. */
  wrapper: string;
  /** The label element inside the wrapper. */
  label: string;
}

/** What a board's rendered form needs beyond its selector. */
export interface PortalDomReadOptions {
  /** The board's field wrapper and label, for controls that carry no name or id. */
  fieldBox?: PortalDomFieldBox | undefined;
}

/**
 * Reads the controls of one application form from the rendered page.
 *
 * @param page The page the driver opened.
 * @param selector The board's one application form selector.
 * @param options The board's field wrapper, for a form whose controls carry no name or id.
 * @returns The form's questions, in page order; empty when the page has no single form.
 */
export async function readPortalFormQuestions(
  page: Page,
  selector: string,
  options: PortalDomReadOptions = {},
): Promise<PortalQuestion[]> {
  return page.evaluate<
    PortalQuestion[],
    {
      fieldBox: PortalDomFieldBox | null;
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
          return raw
            .replaceAll(/[*✱]/gu, "")
            .replaceAll(/\s*\(required\)/giu, "")
            .replaceAll(/\s+/gu, " ")
            .trim();
        },
        /**
         * Whether a placeholder only shows the expected shape ("MM/DD/YYYY") rather than the question.
         * @param text The placeholder text.
         * @returns True for a format hint.
         */
        looksLikeFormat(text: string) {
          return (
            /(?:mm|dd|yyyy|yy)[\s/\-.]*(?:mm|dd|yyyy|yy)/iu.test(text) ||
            /^\s*(?:e\.g\.|eg\.|example)\b/iu.test(text) ||
            /^[\d/\-.:,\s]+$/u.test(text)
          );
        },
        /**
         * Whether a text input opens a list of options (react-select, Paylocity's input-select).
         * @param element The control being read.
         * @returns True when the input drives a select.
         */
        isSelectLike(element: Element) {
          if (
            element.getAttribute("role") === "combobox" ||
            element.getAttribute("aria-autocomplete") === "list" ||
            element.getAttribute("aria-haspopup") === "listbox"
          ) {
            return true;
          }

          const wrapper = element.closest("[aria-haspopup='listbox']");

          return wrapper?.querySelector("input") === element;
        },
      };

      // A design-system label often wraps its own control and that control's chosen value ("Country United
      // States"). Only the label's own words name the question.
      const ownTextOf = (node: Element | null) => {
        if (node === null) {
          return "";
        }

        const clone = node.cloneNode(true);

        if (!(clone instanceof Element)) {
          return dom.clean(node.textContent);
        }

        for (const child of clone.querySelectorAll(
          "input, select, textarea, [role='combobox'], [role='listbox'], [class*='single-value'], [class*='Select-value']",
        )) {
          child.remove();
        }

        return dom.clean(clone.textContent);
      };

      const textOf = (id: string) => {
        const node = document.querySelector(`[id="${CSS.escape(id)}"]`);

        if (
          node === null ||
          node.matches(
            "[data-testid*='screen-reader'], .sr-only, [class*='screen-reader'], [class*='visually-hidden']",
          )
        ) {
          return "";
        }

        return dom.clean(node.textContent);
      };

      const labelledByOf = (element: Element) => {
        const ids = element.getAttribute("aria-labelledby");

        if (ids === null || ids.trim() === "") {
          return "";
        }

        return ids
          .split(/\s+/u)
          .map((id) => textOf(id))
          .filter((text) => text !== "")
          .join(" ");
      };

      const boxOf = (element: Element) =>
        input.fieldBox === null
          ? null
          : element.closest(input.fieldBox.wrapper);

      const boxLabelOf = (element: Element) => {
        const box = boxOf(element);

        if (box === null || input.fieldBox === null) {
          return null;
        }

        const label = box.querySelector(input.fieldBox.label);

        if (label === null) {
          return null;
        }

        return {
          required: [...box.querySelectorAll("span, div, em, i, strong")].some(
            (child) => child.textContent.trim() === "*",
          ),
          text: ownTextOf(label),
        };
      };

      const labelFor = (element: Element) => {
        const labelledBy = labelledByOf(element);

        if (labelledBy !== "") {
          return labelledBy;
        }

        const boxLabel = boxLabelOf(element);

        if (boxLabel !== null && boxLabel.text !== "") {
          return boxLabel.text;
        }

        const ariaLabel = element.getAttribute("aria-label");

        if (ariaLabel !== null && ariaLabel.trim() !== "") {
          return dom.clean(ariaLabel);
        }

        const id = element.getAttribute("id");

        if (id !== null && id !== "") {
          const label = root.querySelector(`label[for="${CSS.escape(id)}"]`);

          if (label !== null) {
            const own = ownTextOf(label);

            if (own !== "") {
              return own;
            }
          }
        }

        const placeholder = element.getAttribute("placeholder");

        if (
          placeholder !== null &&
          placeholder.trim() !== "" &&
          !dom.looksLikeFormat(placeholder)
        ) {
          return dom.clean(placeholder);
        }

        const legend = element.closest("fieldset")?.querySelector("legend");

        if (legend !== null && legend !== undefined) {
          const own = ownTextOf(legend);

          if (own !== "") {
            return own;
          }
        }

        const field = element.closest(
          "[class*='form-field'], [class*='form-group'], [class*='field'], [class*='question']",
        );

        const fieldLabel = field?.querySelector(
          "label, legend, [class*='question-title']",
        );

        if (fieldLabel !== null && fieldLabel !== undefined) {
          const own = ownTextOf(fieldLabel);

          if (own !== "") {
            return own;
          }
        }

        const wrapping = element.closest("label");

        if (wrapping !== null) {
          const wrappingLabel = labelledByOf(wrapping);

          return wrappingLabel === "" ? ownTextOf(wrapping) : wrappingLabel;
        }

        return "";
      };

      const markedRequired = (element: Element) => {
        if (
          element.hasAttribute("required") ||
          element.getAttribute("aria-required") === "true" ||
          (boxLabelOf(element)?.required ?? false)
        ) {
          return true;
        }

        const id = element.getAttribute("id");

        const ownLabel =
          id === null || id === ""
            ? element.closest("label")
            : root.querySelector(`label[for="${CSS.escape(id)}"]`);

        return (
          ownLabel !== null &&
          /(?:^|[\s:])(?:\*|✱)(?:\s|$)|\b(?:required|erforderlich|pflichtfeld)\b|\(required\)/iu.test(
            ownLabel.textContent,
          )
        );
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

      const nameOf = (element: Element, label: string) => {
        const own = element.getAttribute("name") ?? element.getAttribute("id");

        if (own !== null && own !== "") {
          return own;
        }

        if (input.fieldBox === null || label === "") {
          return "";
        }

        const folded = label
          .normalize("NFKD")
          .replaceAll(/\p{M}/gu, "")
          .toLowerCase()
          .replaceAll(/[^\p{L}\p{N}]+/gu, "_")
          .replaceAll(/^_+|_+$/gu, "");

        return folded === "" ? "" : folded;
      };

      for (const element of root.querySelectorAll("input, select, textarea")) {
        if (
          element instanceof HTMLInputElement &&
          ["hidden", "submit", "button", "reset", "image"].includes(
            element.type,
          )
        ) {
          continue;
        }

        // A phone field's dial-code combobox belongs to the phone answer, not to a question of its own.
        if (
          element.getAttribute("role") === "combobox" &&
          element.closest(
            "[data-testid*='phone_number-code'], [data-testid*='phone-code'], [class*='phone-code'], [class*='phone-input']",
          ) !== null
        ) {
          continue;
        }

        const label = labelFor(element);
        const fieldName = nameOf(element, label);

        if (fieldName === "" || seen.has(fieldName) || label === "") {
          continue;
        }

        // The dial-code half of a phone field belongs to the phone answer, not to a question of its own.
        if (
          /phone.{0,20}country|country.{0,20}(?:code|phone)|dial(?:ling)?.{0,4}code/iu.test(
            fieldName,
          ) ||
          /phone.{0,20}country|dial(?:ling)?.{0,4}code/iu.test(label)
        ) {
          continue;
        }

        seen.add(fieldName);

        const required = markedRequired(element);

        const sameControls = (kind: "checkbox" | "radio") =>
          [
            ...root.querySelectorAll<HTMLInputElement>(`input[type="${kind}"]`),
          ].filter(
            (candidate) =>
              candidate.getAttribute("name") === fieldName ||
              candidate.getAttribute("id") === fieldName,
          );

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

        const radios = sameControls("radio");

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

        const boxes = sameControls("checkbox");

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

        // A text input that drives a select (react-select and Paylocity's input-select) is an option question,
        // not free text: the plan must match one of the widget's options and the fill must choose it.
        if (element instanceof HTMLInputElement && dom.isSelectLike(element)) {
          const owner = element.getAttribute("aria-owns") ?? "";

          const wrapper = element.closest(
            "[aria-haspopup='listbox'], [class*='select'], [class*='Select']",
          );

          const list =
            owner === ""
              ? (wrapper?.querySelector("[role='listbox']") ?? null)
              : document.querySelector(`[id="${CSS.escape(owner)}"]`);

          questions.push({
            fieldName,
            fieldType: "select",
            label,
            options:
              list === null
                ? []
                : [...list.querySelectorAll("[role='option']")].flatMap(
                    (option) => {
                      const text = ownTextOf(option);

                      return text === "" ? [] : [text];
                    },
                  ),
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
    {
      fieldBox: options.fieldBox ?? null,
      fieldTypes: FIELD_TYPES,
      selector,
    },
  );
}
