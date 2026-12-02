/**
 * Reading a hosted application form out of its first HTML response (`docs/SPEC.md` §8 step 2, §10.2).
 *
 * Ported from Overture `0f52307d:src/server/pipeline/html-form.ts`, trimmed to the pre-submit read. A board
 * that serves its form in the page response (Softgarden, JOIN, Hireology, CareerPlug, HiringThing and the bundle
 * D portals) supplies its own label dictionary and, when it has one, its own skipped-control list; everything
 * else — radio and checkbox grouping, required markers, the fail-closed choice of one form — is the same for
 * every board. A board whose page is only an app shell reads its form from the board's JSON endpoint instead
 * (Manatal, Zoho Recruit) and never from this parser.
 */

import type { FormFieldType, PersonGate } from "../../prep/form.ts";

import { formSignatureForQuestions } from "./questions.ts";

/** One control an approved plan can answer, as the board's own response describes it. */
export interface PortalQuestion {
  /** The control name the page uses. */
  fieldName: string;
  fieldType: FormFieldType;
  label: string;
  options: string[];
  required: boolean;
}

/** The read of one board's form response. */
export interface PortalFormRead {
  /** False when the response carried no recognisable application form. */
  formLoaded: boolean;
  questions: PortalQuestion[];
  /** The board's read path, also used to namespace later changes. */
  path: string;
  /** Controls the parser saw but cannot answer, named for the log. */
  unhandled: string[];
}

/** How one board's form response is read. */
export interface PortalFormReadOptions {
  /** The board's read path, e.g. `softgarden`. */
  path: string;
  /** Canonical labels for the board's standard controls, keyed by their name. */
  labels?: ReadonlyMap<string, string>;
  /** Controls that are never application questions, in addition to the shared list. */
  skipNames?: ReadonlySet<string>;
  /**
   * Detects a gate only the person can pass before the form is parsed. A gate response never contributes a form.
   */
  gateFor?: ((rawHtml: string, url: string) => PersonGate | null) | undefined;
  /**
   * Which `<form>` is the application form, by its attributes.
   *
   * A guest board can render a sign-in or referral form beside the application; without this the read takes the
   * form with a submit button, which may be the wrong one. Absent keeps the shared "largest form" choice.
   */
  formMatch?: (attributes: Readonly<Record<string, string>>) => boolean;
}

const DEFAULT_SKIPPED_NAMES: ReadonlySet<string> = new Set([
  "_token",
  "authenticity_token",
  "csrf_token",
  "csrfmiddlewaretoken",
  "utf8",
  "g-recaptcha-response",
  "cf-turnstile-response",
  "h-captcha-response",
]);

const SILENT_INPUT_TYPES: ReadonlySet<string> = new Set([
  "button",
  "hidden",
  "image",
  "reset",
  "submit",
]);

const UNSUPPORTED_INPUT_TYPES: ReadonlySet<string> = new Set([
  "color",
  "password",
  "range",
  "search",
  "time",
  "week",
]);

const VOID_ELEMENTS: ReadonlySet<string> = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "source",
  "track",
  "wbr",
]);

const CLEAN_SPACE = /\s+/gu;
const REQUIRED_MARKER = /(?:\*|\b(?:erforderlich|required)\b)/iu;

const INPUT_TYPES = new Map<string, FormFieldType>([
  ["date", "date"],
  ["email", "email"],
  ["number", "number"],
  ["tel", "phone"],
  ["text", "text"],
  ["url", "url"],
]);

const NO_LABELS: ReadonlyMap<string, string> = new Map();

interface RawOption {
  label: string;
  value: string;
}

interface RawControl {
  name: string;
  id: string;
  type: string;
  tag: "input" | "select" | "textarea";
  required: boolean;
  options: RawOption[];
  groupLabelIds: string[];
  ownLabel: string;
  placeholder: string;
  ariaLabel: string;
}

interface RawForm {
  controls: RawControl[];
  hasSubmit: boolean;
  matches: boolean;
}

interface OpenGroup {
  labelIds: string[];
  legendId: string | null;
}

function cleanText(value: string) {
  return value.replaceAll(CLEAN_SPACE, " ").trim();
}

function cleanLabel(raw: string) {
  return cleanText(
    raw
      .replaceAll("*", "")
      .replaceAll(/\((?:erforderlich|required|optional)\)/giu, ""),
  );
}

function canonicalLabel(
  labels: ReadonlyMap<string, string>,
  name: string,
  ownLabel: string,
  groupLabel: string,
  placeholder: string,
  ariaLabel: string,
) {
  const standard = labels.get(name);

  if (standard !== undefined) {
    return standard;
  }

  const cleaned = cleanLabel(ownLabel === "" ? groupLabel : ownLabel);

  if (cleaned !== "") {
    return cleaned;
  }

  const fromPlaceholder = cleanLabel(placeholder);
  const fromAria = cleanLabel(ariaLabel);

  if (fromPlaceholder !== "") {
    return fromPlaceholder;
  }

  return fromAria === "" ? name : fromAria;
}

function canonicalGroupLabel(
  labels: ReadonlyMap<string, string>,
  name: string,
  groupLabel: string,
) {
  const standard = labels.get(name);

  if (standard !== undefined) {
    return standard;
  }

  const cleaned = cleanLabel(groupLabel);

  return cleaned === "" ? name : cleaned;
}

function starred(texts: readonly string[]) {
  return texts.some((text) => REQUIRED_MARKER.test(text));
}

function toQuestion(
  control: RawControl,
  labelled: ReadonlyMap<string, string>,
  labels: ReadonlyMap<string, string>,
): PortalQuestion {
  const groupLabel = control.groupLabelIds
    .map((id) => labelled.get(id) ?? "")
    .filter((text) => text !== "")
    .join(" ");

  const label = canonicalLabel(
    labels,
    control.name,
    control.ownLabel,
    groupLabel,
    control.placeholder,
    control.ariaLabel,
  );

  const required = control.required || starred([control.ownLabel, groupLabel]);

  if (control.tag === "select") {
    return {
      fieldName: control.name,
      fieldType: "select",
      label,
      options: control.options.flatMap((option) =>
        option.value === "" ? [] : [cleanText(option.label)],
      ),
      required,
    };
  }

  if (control.tag === "textarea") {
    return {
      fieldName: control.name,
      fieldType: "textarea",
      label,
      options: [],
      required,
    };
  }

  if (control.type === "file") {
    return {
      fieldName: control.name,
      fieldType: "file",
      label,
      options: [],
      required,
    };
  }

  if (control.type === "checkbox") {
    return {
      fieldName: control.name,
      fieldType: "checkbox",
      label,
      options: [],
      required,
    };
  }

  if (control.type === "radio") {
    return {
      fieldName: control.name,
      fieldType: "radio",
      label,
      options: [],
      required,
    };
  }

  return {
    fieldName: control.name,
    fieldType: INPUT_TYPES.get(control.type) ?? "text",
    label,
    options: [],
    required,
  };
}

function groupedQuestions(
  controls: readonly RawControl[],
  labelled: ReadonlyMap<string, string>,
  labels: ReadonlyMap<string, string>,
) {
  const questions: PortalQuestion[] = [];
  const seen = new Set<string>();

  for (const control of controls) {
    if (seen.has(control.name)) {
      continue;
    }

    seen.add(control.name);

    const group = controls.filter(
      (candidate) => candidate.name === control.name,
    );

    if (
      control.type === "radio" ||
      (control.type === "checkbox" && group.length > 1)
    ) {
      const [first] = group;

      if (first === undefined) {
        continue;
      }

      const groupLabel = first.groupLabelIds
        .map((id) => labelled.get(id) ?? "")
        .filter((text) => text !== "")
        .join(" ");

      questions.push({
        fieldName: first.name,
        fieldType: control.type === "radio" ? "radio" : "multiselect",
        label: canonicalGroupLabel(labels, first.name, groupLabel),
        options: group.map((entry) => cleanLabel(entry.ownLabel) || entry.id),
        required:
          group.some((entry) => entry.required) ||
          starred(group.flatMap((entry) => [entry.ownLabel, groupLabel])),
      });

      continue;
    }

    questions.push(toQuestion(control, labelled, labels));
  }

  return questions;
}

/**
 * Parses a server-rendered application page into the questions a plan can answer.
 *
 * The form with a submit control wins; a page with no control-bearing form reports `formLoaded: false`, so an
 * unreadable form is never mistaken for an empty one. The read happens in the response text, without a browser.
 *
 * @param rawHtml The board's first HTML response for the apply page.
 * @param options The board's read path, label dictionary and extra skipped control names.
 * @returns The form's questions, whether a form was found, and any control the read cannot fill.
 */
/**
 * Registers an element's end-tag handler, or unwinds at once when it can never end.
 *
 * A page may write a self-closing element (`<path id="Vector" … />`) that HTMLRewriter reports as having no end
 * tag; registering a handler for it throws. Such an element has no contents, so the caller's unwind runs here.
 *
 * @param element The element the handler is for.
 * @param onEnd What closing the element would do.
 */
function whenClosed(
  element: { onEndTag: (handler: () => void) => void },
  onEnd: () => void,
) {
  try {
    element.onEndTag(onEnd);
  } catch {
    onEnd();
  }
}

export async function readPortalFormHtml(
  rawHtml: string,
  options: PortalFormReadOptions,
): Promise<PortalFormRead> {
  const skipNames =
    options.skipNames === undefined
      ? DEFAULT_SKIPPED_NAMES
      : new Set([...DEFAULT_SKIPPED_NAMES, ...options.skipNames]);

  const labels = options.labels ?? NO_LABELS;
  const forms: RawForm[] = [];
  const formStack: RawForm[] = [];
  const groupStack: OpenGroup[] = [];
  const selectStack: RawControl[] = [];
  const labelled = new Map<string, string>();
  const labelStack: { controls: RawControl[]; id: string; text: string }[] = [];
  const idStack: { id: string; text: string }[] = [];
  const legendStack: { group: OpenGroup; text: string }[] = [];
  const unhandled: string[] = [];
  let legendCounter = 0;

  const currentForm = () => formStack.at(-1);

  const currentGroupLabelIds = () => [...(groupStack.at(-1)?.labelIds ?? [])];

  const pushControl = (control: RawControl) => {
    const form = currentForm();

    if (form === undefined) {
      return false;
    }

    form.controls.push(control);

    const label = labelStack.at(-1);

    if (label !== undefined) {
      label.controls.push(control);
    }

    return true;
  };

  const rewriter = new HTMLRewriter()
    .on("form", {
      element(element) {
        const attributes: Record<string, string> = {};

        for (const name of [
          "action",
          "class",
          "data-qa-id",
          "data-testid",
          "id",
          "method",
          "name",
        ]) {
          const value = element.getAttribute(name);

          if (value !== null) {
            attributes[name] = value;
          }
        }

        const form: RawForm = {
          controls: [],
          hasSubmit: false,
          matches: options.formMatch?.(attributes) ?? false,
        };

        forms.push(form);
        formStack.push(form);

        whenClosed(element, () => {
          formStack.pop();
        });
      },
    })
    .on("button, input[type='submit']", {
      element(element) {
        const form = currentForm();

        if (form === undefined) {
          return;
        }

        const tagged =
          element.tagName === "button"
            ? "button"
            : element.getAttribute("type");

        if (tagged === "button" || tagged === "submit") {
          form.hasSubmit = true;
        }
      },
    })
    .on("[role='group'], fieldset", {
      element(element) {
        legendCounter += 1;

        const legendId =
          element.tagName === "fieldset"
            ? `html-form-legend-${String(legendCounter)}`
            : null;

        const group: OpenGroup = {
          labelIds: (element.getAttribute("aria-labelledby") ?? "")
            .split(CLEAN_SPACE)
            .filter((id) => id !== ""),
          legendId,
        };

        if (legendId !== null) {
          group.labelIds.push(legendId);
          legendStack.push({ group, text: "" });
        }

        groupStack.push(group);

        whenClosed(element, () => {
          if (legendId !== null) {
            legendStack.pop();
          }

          groupStack.pop();
        });
      },
    })
    .on("legend", {
      element(element) {
        whenClosed(element, () => {
          const entry = legendStack.at(-1);

          if (entry !== undefined && entry.group.legendId !== null) {
            labelled.set(entry.group.legendId, cleanText(entry.text));
          }
        });
      },
      text(text) {
        const entry = legendStack.at(-1);

        if (entry !== undefined) {
          entry.text += text.text;
        }
      },
    })
    .on("[id]", {
      element(element) {
        if (VOID_ELEMENTS.has(element.tagName)) {
          return;
        }

        idStack.push({ id: element.getAttribute("id") ?? "", text: "" });

        whenClosed(element, () => {
          const entry = idStack.pop();

          if (
            entry !== undefined &&
            entry.id !== "" &&
            !labelled.has(entry.id)
          ) {
            labelled.set(entry.id, cleanText(entry.text));
          }
        });
      },
      text(text) {
        const entry = idStack.at(-1);

        if (entry !== undefined) {
          entry.text += text.text;
        }
      },
    })
    .on("label", {
      element(element) {
        labelStack.push({
          controls: [],
          id: element.getAttribute("for") ?? "",
          text: "",
        });

        whenClosed(element, () => {
          const entry = labelStack.pop();

          if (entry === undefined) {
            return;
          }

          const text = cleanText(entry.text);

          if (entry.id !== "") {
            labelled.set(entry.id, text);
          }

          for (const control of entry.controls) {
            if (control.ownLabel === "") {
              control.ownLabel = text;
            }
          }
        });
      },
      text(text) {
        const entry = labelStack.at(-1);

        if (entry !== undefined) {
          entry.text += text.text;
        }
      },
    })
    .on("select", {
      element(element) {
        const selectName = element.getAttribute("name") ?? "";

        if (selectName !== "" && skipNames.has(selectName)) {
          return;
        }

        const control: RawControl = {
          ariaLabel: element.getAttribute("aria-label") ?? "",
          groupLabelIds: currentGroupLabelIds(),
          id: element.getAttribute("id") ?? "",
          name: element.getAttribute("name") ?? "",
          options: [],
          ownLabel: "",
          placeholder: "",
          required:
            element.hasAttribute("required") ||
            element.getAttribute("aria-required") === "true",
          tag: "select",
          type: "select",
        };

        if (pushControl(control)) {
          selectStack.push(control);

          whenClosed(element, () => {
            selectStack.pop();
          });
        }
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

        whenClosed(element, () => {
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
        pushControl({
          ariaLabel: element.getAttribute("aria-label") ?? "",
          groupLabelIds: currentGroupLabelIds(),
          id: element.getAttribute("id") ?? "",
          name: element.getAttribute("name") ?? "",
          options: [],
          ownLabel: "",
          placeholder: element.getAttribute("placeholder") ?? "",
          required:
            element.hasAttribute("required") ||
            element.getAttribute("aria-required") === "true",
          tag: "textarea",
          type: "textarea",
        });
      },
    })
    .on("input", {
      element(element) {
        const type = (element.getAttribute("type") ?? "text").toLowerCase();

        const name =
          element.getAttribute("name") ?? element.getAttribute("id") ?? "";

        if (
          name === "" ||
          skipNames.has(name) ||
          SILENT_INPUT_TYPES.has(type)
        ) {
          return;
        }

        if (UNSUPPORTED_INPUT_TYPES.has(type)) {
          unhandled.push(`${name}: ${type}`);

          return;
        }

        if (
          type !== "file" &&
          !INPUT_TYPES.has(type) &&
          type !== "radio" &&
          type !== "checkbox"
        ) {
          unhandled.push(`${name}: ${type}`);

          return;
        }

        pushControl({
          ariaLabel: element.getAttribute("aria-label") ?? "",
          groupLabelIds: currentGroupLabelIds(),
          id: element.getAttribute("id") ?? "",
          name,
          options: [],
          ownLabel: "",
          placeholder: element.getAttribute("placeholder") ?? "",
          required:
            element.hasAttribute("required") ||
            element.getAttribute("aria-required") === "true",
          tag: "input",
          type,
        });
      },
    });

  await rewriter.transform(new Response(rawHtml)).text();

  const populated = forms.filter((form) => form.controls.length > 0);
  const scoped = populated.filter((form) => form.matches);

  const chosen =
    (scoped.length > 0 ? scoped : populated)
      .toSorted((left, right) => {
        if (left.hasSubmit !== right.hasSubmit) {
          return left.hasSubmit ? -1 : 1;
        }

        return right.controls.length - left.controls.length;
      })
      .at(0) ?? null;

  if (chosen === null) {
    return {
      formLoaded: false,
      path: options.path,
      questions: [],
      unhandled,
    };
  }

  const controls = chosen.controls.flatMap((control) => {
    // Hireology and other guest boards render their controls with an id and no name; the id is the stable
    // handle both the plan and the filler use, so it becomes the field name when the board omits one.
    const fieldName = control.name === "" ? control.id : control.name;

    if (fieldName === "") {
      return [];
    }

    return [
      {
        ...control,
        name: fieldName,
        ownLabel:
          control.ownLabel === ""
            ? (labelled.get(control.id) ?? "")
            : control.ownLabel,
      },
    ];
  });

  const questions = groupedQuestions(controls, labelled, labels).filter(
    (question) => question.fieldName !== "",
  );

  return { formLoaded: true, path: options.path, questions, unhandled };
}

/** One board's read, with the signature that namespaces its cached plan. */
export interface SignedPortalFormRead extends PortalFormRead {
  formSignature: string;
}

/**
 * Signs one board's read with its field names, so a changed form never answers from a stale plan.
 *
 * @param read The board's parsed form response.
 * @returns The same read plus its stable signature, empty when the form had no fillable control.
 */
export function signedPortalFormRead(
  read: PortalFormRead,
): SignedPortalFormRead {
  return {
    ...read,
    formSignature:
      read.questions.length === 0
        ? ""
        : formSignatureForQuestions(read.path, read.questions),
  };
}
