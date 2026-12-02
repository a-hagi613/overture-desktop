/**
 * HERP's HTTP reader (`docs/SPEC.md` §8 step 2).
 *
 * Ported from Overture `0f52307d:src/server/pipeline/wave2-forms.ts` (`readHerpFormHtml`) and
 * `src/server/dispatch/ats/herp.ts`. HERP renders one React form for every employer, and the apply page carries
 * the employer's visible fields and the locale's own labels as props, so prep reads those instead of a rendered
 * page. The privacy consent is always on the form, in the locale's language.
 */

import { z } from "zod";

import type { FormFieldType, FormRead } from "../../prep/form.ts";
import { parseJsonValue } from "../greenhouse/reader.ts";
import type { JsonValue } from "../greenhouse/reader.ts";
import type { PortalQuestion } from "../portal/html-form.ts";

import { portalQuestionsRead } from "../portal/reader.ts";

/**
 * The one HERP application form: the privacy consent is the control every HERP apply form carries, so it
 * identifies the form, and a page with a second copy fails closed.
 */
export const HERP_FORM_SELECTOR = "form:has(input[name='privacyPolicy'])";

const herpPropsSchema = z.looseObject({
  applyForm: z.record(z.string(), z.string()).optional(),
  applyFormPage: z.boolean().optional(),
  i18n: z
    .object({
      default: z
        .record(
          z.string(),
          z.looseObject({
            ariaLabel: z.string().optional(),
            label: z.string().optional(),
          }),
        )
        .optional(),
    })
    .optional(),
});

interface HerpFieldSpec {
  configKey: string;
  fieldName: string;
  fieldType: FormFieldType;
  labelKey: string;
  required: boolean;
}

/** The fields HERP can show, in the order its form renders them. */
const HERP_FIELDS: readonly HerpFieldSpec[] = [
  {
    configKey: "name",
    fieldName: "name",
    fieldType: "text",
    labelKey: "name",
    required: true,
  },
  {
    configKey: "email",
    fieldName: "email",
    fieldType: "email",
    labelKey: "email",
    required: true,
  },
  {
    configKey: "telephoneNumber",
    fieldName: "telephoneNumber",
    fieldType: "phone",
    labelKey: "phone",
    required: false,
  },
  {
    configKey: "currentCompany",
    fieldName: "currentCompany",
    fieldType: "text",
    labelKey: "currentCompany",
    required: false,
  },
  {
    configKey: "age",
    fieldName: "age",
    fieldType: "text",
    labelKey: "age",
    required: false,
  },
  {
    configKey: "education",
    fieldName: "education",
    fieldType: "text",
    labelKey: "education",
    required: false,
  },
  {
    configKey: "career",
    fieldName: "career",
    fieldType: "textarea",
    labelKey: "workExpirences",
    required: false,
  },
  {
    configKey: "currentAnnualSalary",
    fieldName: "currentAnnualSalary",
    fieldType: "text",
    labelKey: "currentAnnualSalary",
    required: false,
  },
  {
    configKey: "minDesiredSalary",
    fieldName: "minDesiredSalary",
    fieldType: "text",
    labelKey: "minDesiredSalary",
    required: false,
  },
  {
    configKey: "desiredSalary",
    fieldName: "desiredSalary",
    fieldType: "text",
    labelKey: "desiredSalary",
    required: false,
  },
  {
    configKey: "messageToCompany",
    fieldName: "messageToCompany",
    fieldType: "textarea",
    labelKey: "message",
    required: false,
  },
  {
    configKey: "links",
    fieldName: "links",
    fieldType: "url",
    labelKey: "website",
    required: false,
  },
  {
    configKey: "dateOfBirth",
    fieldName: "dateOfBirth",
    fieldType: "date",
    labelKey: "dateOfBirth",
    required: false,
  },
  {
    configKey: "namePronunciation",
    fieldName: "namePronunciation",
    fieldType: "text",
    labelKey: "namePronunciation",
    required: false,
  },
  {
    configKey: "additionalRequirements",
    fieldName: "additionalRequirements",
    fieldType: "textarea",
    labelKey: "additionalRequirements",
    required: false,
  },
];

/** The uploads HERP can show; the resume slot is optional on every employer's form. */
const HERP_FILE_FIELDS: readonly HerpFieldSpec[] = [
  {
    configKey: "resume",
    fieldName: "resumes",
    fieldType: "file",
    labelKey: "resume",
    required: false,
  },
  {
    configKey: "careerSummaries",
    fieldName: "careerSummaries",
    fieldType: "file",
    labelKey: "cv",
    required: false,
  },
  {
    configKey: "otherFile",
    fieldName: "otherFiles",
    fieldType: "file",
    labelKey: "otherFiles",
    required: false,
  },
];

/**
 * Finds the JSON object a page embeds after a marker, reading balanced brackets inside the script text.
 *
 * @param source The page HTML.
 * @param marker The attribute or property the object follows.
 * @returns The parsed value, or null when the page carries none.
 */
function jsonValueAfter(source: string, marker: string): JsonValue | null {
  const index = source.indexOf(marker);

  if (index === -1) {
    return null;
  }

  const startIndex =
    source.slice(index + marker.length).search(/[[{]/u) + index + marker.length;

  if (startIndex < index) {
    return null;
  }

  const open = source[startIndex];
  const close = open === "[" ? "]" : "}";
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let cursor = startIndex; cursor < source.length; cursor += 1) {
    const character = source[cursor];

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (character === "\\") {
        escaped = true;
      } else if (character === '"') {
        inString = false;
      }

      continue;
    }

    if (character === '"') {
      inString = true;
    } else if (character === open) {
      depth += 1;
    } else if (character === close) {
      depth -= 1;

      if (depth === 0) {
        try {
          return parseJsonValue(source.slice(startIndex, cursor + 1));
        } catch {
          return null;
        }
      }
    }
  }

  return null;
}

const cleanLabel = (raw: string) => raw.replaceAll(/\s+/gu, " ").trim();

/**
 * Reads a HERP apply page's embedded React props into a planner outcome.
 *
 * @param rawHtml The apply page's first HTML response.
 * @returns The plan, or `unavailable` when the page is not a HERP apply form.
 */
export function readHerpFormHtml(rawHtml: string): FormRead {
  const parsed = herpPropsSchema.safeParse(
    jsonValueAfter(rawHtml, 'id="herp-react-props"'),
  );

  if (!parsed.success || parsed.data.applyFormPage !== true) {
    return {
      kind: "unavailable",
      detail: "the HERP apply page carried no form props",
    };
  }

  const applyForm = parsed.data.applyForm ?? {};
  const labels = parsed.data.i18n?.default ?? {};

  const labelFor = (key: string) =>
    cleanLabel(labels[key]?.label ?? labels[key]?.ariaLabel ?? "");

  const visible = (configKey: string) =>
    configKey === "name" ||
    configKey === "email" ||
    applyForm[configKey] === "visible";

  const questions: PortalQuestion[] = [];

  for (const field of [...HERP_FIELDS, ...HERP_FILE_FIELDS]) {
    if (!visible(field.configKey)) {
      continue;
    }

    const label = labelFor(field.labelKey);

    if (label === "") {
      continue;
    }

    questions.push({
      fieldName: field.fieldName,
      fieldType: field.fieldType,
      label,
      options: [],
      required: field.required,
    });
  }

  const privacyLabel = cleanLabel(labels["privacyPolicy"]?.ariaLabel ?? "");

  if (privacyLabel !== "") {
    questions.push({
      fieldName: "privacyPolicy",
      fieldType: "checkbox",
      label: privacyLabel,
      options: [],
      required: true,
    });
  }

  return portalQuestionsRead(questions);
}

/**
 * Turns a HERP posting URL into its apply form URL.
 *
 * @param url The posting or apply URL.
 * @returns The apply URL, or null when the URL is not a HERP job page.
 */
export function herpApplyUrl(url: string) {
  let parsed: URL;

  try {
    parsed = new URL(url);
  } catch {
    return null;
  }

  if (!/^\/v\d+\/[^/]+\/[^/]+/u.test(parsed.pathname)) {
    return null;
  }

  if (/\/apply\/?$/u.test(parsed.pathname)) {
    return parsed.toString();
  }

  parsed.pathname = `${parsed.pathname.replace(/\/+$/u, "")}/apply`;

  return parsed.toString();
}
