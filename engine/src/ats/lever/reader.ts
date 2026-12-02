import type { Page } from "playwright-core";

import type { QuestionFieldType } from "../greenhouse/forms/types.ts";
import type { FormFetcher, ReadFormQuestion } from "../portal/questions.ts";

import {
  formSignatureForQuestions,
  readFormOverHttp,
} from "../portal/questions.ts";

/**
 * Lever's form reader (`docs/SPEC.md` §7.3, §8 step 2).
 *
 * Ported from Overture `0f52307d:src/server/pipeline/form-read.ts` (`readLeverFormHtml`) and
 * `src/server/dispatch/ats/lever.ts` (`readLeverQuestions`). Lever serves the application form in its first
 * HTML response, so prep reads it over plain HTTP; the browser reader is the fallback for a page HTTP could
 * not see.
 */

/** Lever's public job hosts; the posting carries which region it belongs to. */
export const LEVER_JOB_ORIGINS = {
  eu: "https://jobs.eu.lever.co",
  us: "https://jobs.lever.co",
} as const;

/** Controls Lever posts that are never application questions. */
export const LEVER_SKIP_NAMES = [
  "accountId",
  "h-captcha-response",
  "linkedInData",
  "origin",
  "referer",
  "resumeStorageId",
  "selectedLocation",
  "socialReferralKey",
  "socialSource",
  "source",
  "timezone",
];

/** Lever's raw input types mapped to the field kinds a plan can answer. */
export const LEVER_FIELD_TYPES = new Map<string, QuestionFieldType>([
  ["email", "email"],
  ["tel", "phone"],
  ["url", "url"],
  ["number", "number"],
  ["date", "date"],
]);

/**
 * Builds the apply URL for one Lever posting.
 *
 * @param input The board token, posting id, region and an optional origin override for tests.
 * @returns The absolute apply URL.
 */
export function leverApplyUrl(input: {
  tenant: string;
  atsJobId: string;
  region: "us" | "eu";
  origin?: string | undefined;
}) {
  const origin = input.origin ?? LEVER_JOB_ORIGINS[input.region];

  return `${origin}/${encodeURIComponent(input.tenant)}/${encodeURIComponent(input.atsJobId)}/apply`;
}

const CLEAN_SPACE = /\s+/gu;
const GENERIC_LABEL = /^please (?:check|select) all that apply:?$/iu;

function cleanText(value: string) {
  return value.replaceAll(/[✱*]/gu, "").replaceAll(CLEAN_SPACE, " ").trim();
}

interface RawOption {
  label: string;
  value: string;
}

interface RawControl {
  name: string;
  type: string;
  value: string;
  required: boolean;
  tag: "input" | "select" | "textarea";
  options: RawOption[];
  checkIndex: number;
}

interface RawBox {
  label: string;
  labelInner: string;
  required: boolean;
  heading: string;
  optionTexts: string[];
  controls: RawControl[];
}

function pushOption(box: RawBox | undefined, text: string) {
  box?.optionTexts.push(cleanText(text));
}

function rawControlsToQuestions(boxes: readonly RawBox[]): ReadFormQuestion[] {
  const questions: ReadFormQuestion[] = [];

  for (const box of boxes) {
    const inner = cleanText(box.labelInner);
    const full = cleanText(box.label);
    let label = inner === "" ? full : inner;

    if (GENERIC_LABEL.test(inner)) {
      label = box.heading === "" ? inner : box.heading;
    }

    if (label === "" || box.controls.length === 0) {
      continue;
    }

    const groups = new Map<string, RawControl[]>();

    for (const control of box.controls) {
      groups.set(control.name, [...(groups.get(control.name) ?? []), control]);
    }

    for (const [fieldName, controls] of groups) {
      const [first] = controls;

      if (
        first === undefined ||
        fieldName === "" ||
        LEVER_SKIP_NAMES.includes(fieldName) ||
        (first.tag === "input" &&
          ["hidden", "submit", "button", "reset", "image"].includes(first.type))
      ) {
        continue;
      }

      const required =
        box.required || controls.some((control) => control.required);

      if (first.tag === "select") {
        questions.push({
          fieldName,
          fieldType: "select",
          label,
          options: first.options.flatMap((option) =>
            option.value === "" ? [] : [option.label],
          ),
          required,
        });

        continue;
      }

      if (first.tag === "textarea") {
        questions.push({
          fieldName,
          fieldType: "textarea",
          label,
          options: [],
          required,
        });

        continue;
      }

      if (first.type === "file") {
        questions.push({
          fieldName,
          fieldType: "file",
          label,
          options: [],
          required,
        });

        continue;
      }

      if (first.type === "checkbox" || first.type === "radio") {
        const checks = controls.filter(
          (control) => control.type === "checkbox" || control.type === "radio",
        );

        questions.push({
          fieldName,
          fieldType: first.type === "radio" ? "radio" : "multiselect",
          label,
          options: checks.map((control) => {
            const text = box.optionTexts[control.checkIndex] ?? "";

            return text === "" ? control.value : text;
          }),
          required,
        });

        continue;
      }

      questions.push({
        fieldName,
        fieldType: LEVER_FIELD_TYPES.get(first.type) ?? "text",
        label,
        options: [],
        required,
      });
    }
  }

  return questions;
}

/**
 * Parses a Lever apply page from its HTML response.
 *
 * @param rawHtml The server-rendered apply page.
 * @returns The questions, the form signature and the read path.
 */
export async function readLeverFormHtml(rawHtml: string) {
  const boxes: RawBox[] = [];
  const boxStack: RawBox[] = [];
  const optionStack: string[] = [];
  const selectStack: RawControl[] = [];

  let headingText = "";
  let lastHeading = "";
  let checksInBox = 0;

  const currentBox = () => boxStack.at(-1);

  const rewriter = new HTMLRewriter()
    .on("h1, h2, h3, h4", {
      element(element) {
        headingText = "";

        element.onEndTag(() => {
          lastHeading = cleanText(headingText);
        });
      },
      text(text) {
        headingText += text.text;
      },
    })
    .on(".application-question", {
      element(element) {
        const box: RawBox = {
          controls: [],
          heading: cleanText(lastHeading),
          label: "",
          labelInner: "",
          optionTexts: [],
          required: false,
        };

        boxes.push(box);
        boxStack.push(box);
        checksInBox = 0;

        element.onEndTag(() => {
          boxStack.pop();
        });
      },
    })
    .on(".application-label", {
      element() {
        const box = currentBox();

        if (box !== undefined) {
          box.label = "";
        }
      },
      text(text) {
        const box = currentBox();

        if (box !== undefined) {
          box.label += text.text;
        }
      },
    })
    .on(".application-label .text", {
      element() {
        const box = currentBox();

        if (box !== undefined) {
          box.labelInner = "";
        }
      },
      text(text) {
        const box = currentBox();

        if (box !== undefined) {
          box.labelInner += text.text;
        }
      },
    })
    .on(".application-question .required", {
      element() {
        const box = currentBox();

        if (box !== undefined) {
          box.required = true;
        }
      },
    })
    .on(".application-answer-alternative", {
      element(element) {
        optionStack.push("");

        element.onEndTag(() => {
          pushOption(currentBox(), optionStack.pop() ?? "");
        });
      },
      text(text) {
        optionStack[optionStack.length - 1] =
          (optionStack.at(-1) ?? "") + text.text;
      },
    })
    .on(".eeo-option-text", {
      element(element) {
        optionStack.push("");

        element.onEndTag(() => {
          pushOption(currentBox(), optionStack.pop() ?? "");
        });
      },
      text(text) {
        optionStack[optionStack.length - 1] =
          (optionStack.at(-1) ?? "") + text.text;
      },
    })
    .on("select", {
      element(element) {
        const box = currentBox();

        if (box === undefined) {
          return;
        }

        const control: RawControl = {
          checkIndex: 0,
          name: element.getAttribute("name") ?? "",
          options: [],
          required: element.getAttribute("required") !== null,
          tag: "select",
          type: "select",
          value: "",
        };

        box.controls.push(control);
        selectStack.push(control);

        element.onEndTag(() => {
          selectStack.pop();
        });
      },
    })
    .on("option", {
      element(element) {
        const select = selectStack.at(-1);

        if (select === undefined) {
          return;
        }

        select.options.push({
          label: "",
          value: element.getAttribute("value") ?? "",
        });

        element.onEndTag(() => {
          const option = select.options.at(-1);

          if (option !== undefined) {
            option.label = cleanText(option.label);
          }
        });
      },
      text(text) {
        const option = selectStack.at(-1)?.options.at(-1);

        if (option !== undefined) {
          option.label += text.text;
        }
      },
    })
    .on("textarea", {
      element(element) {
        const box = currentBox();

        if (box === undefined) {
          return;
        }

        box.controls.push({
          checkIndex: 0,
          name: element.getAttribute("name") ?? "",
          options: [],
          required: element.getAttribute("required") !== null,
          tag: "textarea",
          type: "textarea",
          value: "",
        });
      },
    })
    .on("input", {
      element(element) {
        const box = currentBox();

        if (box === undefined) {
          return;
        }

        const type = (element.getAttribute("type") ?? "text").toLowerCase();
        let checkIndex = 0;

        if (type === "checkbox" || type === "radio") {
          checkIndex = checksInBox;
          checksInBox += 1;
        }

        box.controls.push({
          checkIndex,
          name: element.getAttribute("name") ?? "",
          options: [],
          required: element.getAttribute("required") !== null,
          tag: "input",
          type,
          value: element.getAttribute("value") ?? "",
        });
      },
    });

  await rewriter.transform(new Response(rawHtml)).text();

  const questions = rawControlsToQuestions(boxes);

  return {
    formLoaded: boxes.length > 0,
    formSignature: formSignatureForQuestions("lever_html", questions),
    path: "lever_html" as const,
    questions,
  };
}

/**
 * Reads Lever's apply page over HTTP.
 *
 * @param input The board token, posting id and region.
 * @param fetcher The HTTP function; tests pass a fixture-backed one.
 * @returns The parsed form, or null when the page could not be read.
 */
export async function fetchLeverForm(
  input: {
    tenant: string;
    atsJobId: string;
    region: "us" | "eu";
    origin?: string | undefined;
  },
  fetcher?: FormFetcher,
): Promise<Awaited<ReturnType<typeof readLeverFormHtml>> | null> {
  return await readFormOverHttp(
    leverApplyUrl(input),
    async (body) => await readLeverFormHtml(body),
    fetcher,
  );
}

/**
 * The browser fallback: reads Lever's rendered form controls.
 *
 * @param page The apply page the browser opened.
 * @returns The questions, with their labels, kinds, options and required flags.
 */
export async function readLeverQuestions(
  page: Page,
): Promise<ReadFormQuestion[]> {
  return page.evaluate(
    (input: {
      skip: string[];
      fieldTypes: [string, QuestionFieldType][];
      uploadNoise: string;
    }) => {
      const form = document.querySelector("form#application-form");
      const fieldTypes = new Map(input.fieldTypes);

      const labelText = (element: Element | null | undefined) => {
        if (element === null || element === undefined) {
          return "";
        }

        const clone = element.cloneNode(true);

        if (!(clone instanceof Element)) {
          return "";
        }

        for (const noise of clone.querySelectorAll(input.uploadNoise)) {
          noise.remove();
        }

        return clone.textContent
          .replaceAll(/[✱*]/gu, "")
          .replaceAll(/\s+/gu, " ")
          .trim();
      };

      if (form === null) {
        return [];
      }

      const groups = new Map<
        string,
        (HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement)[]
      >();

      for (const element of form.querySelectorAll<
        HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
      >("input, select, textarea")) {
        const name = element.getAttribute("name") ?? "";
        const type = element instanceof HTMLInputElement ? element.type : "";

        if (
          name === "" ||
          input.skip.includes(name) ||
          type === "hidden" ||
          type === "submit" ||
          type === "button"
        ) {
          continue;
        }

        groups.set(name, [...(groups.get(name) ?? []), element]);
      }

      const questions: ReadFormQuestion[] = [];

      const GENERIC_CHECKBOX_LABEL =
        /^please (?:check|select) all that apply:?$/iu;

      for (const [fieldName, elements] of groups) {
        const [first] = elements;

        if (first === undefined) {
          continue;
        }

        const box = first.closest(".application-question");

        const labelElement = box?.querySelector(".application-label");

        const innerLabel = labelText(
          labelElement?.querySelector(".text") ?? labelElement,
        );

        const heading = box
          ?.closest(".section")
          ?.querySelector(":scope > h1, :scope > h2, :scope > h3, :scope > h4");

        const label = GENERIC_CHECKBOX_LABEL.test(innerLabel)
          ? (heading?.textContent ?? "").replaceAll(/\s+/gu, " ").trim() ||
            innerLabel
          : innerLabel;

        if (label === "") {
          continue;
        }

        const required =
          elements.some((element) => element.required) ||
          (labelElement === null || labelElement === undefined
            ? false
            : labelElement.querySelector(".required") !== null);

        const checks = elements.filter(
          (element): element is HTMLInputElement =>
            element instanceof HTMLInputElement &&
            (element.type === "checkbox" || element.type === "radio"),
        );

        if (first instanceof HTMLInputElement && first.type === "file") {
          questions.push({
            fieldName,
            fieldType: "file",
            label,
            options: [],
            required,
          });

          continue;
        }

        if (checks.length > 0) {
          questions.push({
            fieldName,
            label,
            fieldType: checks[0]?.type === "radio" ? "radio" : "multiselect",
            required,
            options: checks.map((element) => {
              const alternative =
                element.parentElement?.querySelector(
                  ".application-answer-alternative, .eeo-option-text",
                )?.textContent ?? "";

              const text = alternative.replaceAll(/\s+/gu, " ").trim();

              return text === "" ? element.value : text;
            }),
          });
        } else if (first instanceof HTMLSelectElement) {
          questions.push({
            fieldName,
            label,
            fieldType: "select",
            required,
            options: [...first.options].flatMap((option) =>
              option.value === ""
                ? []
                : [option.textContent.replaceAll(/\s+/gu, " ").trim()],
            ),
          });
        } else if (first instanceof HTMLTextAreaElement) {
          questions.push({
            fieldName,
            label,
            fieldType: "textarea",
            required,
            options: [],
          });
        } else {
          const type = first instanceof HTMLInputElement ? first.type : "";

          questions.push({
            fieldName,
            label,
            fieldType: fieldTypes.get(type) ?? "text",
            required,
            options: [],
          });
        }
      }

      return questions;
    },
    {
      fieldTypes: [...LEVER_FIELD_TYPES],
      skip: LEVER_SKIP_NAMES,
      uploadNoise:
        ".resume-upload-working, .resume-upload-success, .resume-upload-failure, .resume-upload-oversize, .filename, .default-label, [class*='upload-label'], [class*='upload-status']",
    },
  );
}
