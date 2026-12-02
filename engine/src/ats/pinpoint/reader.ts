import { z } from "zod";

import type {
  PortalQuestion,
  SignedPortalFormRead,
} from "../portal/html-form.ts";
import type { FormFetcher } from "../portal/questions.ts";

import {
  readPortalFormHtml,
  signedPortalFormRead,
} from "../portal/html-form.ts";
import { fetchFormPage, readFormOverHttp } from "../portal/questions.ts";

/**
 * The Pinpoint HTTP reader (`docs/SPEC.md` §7.3, §8 step 2).
 *
 * Ported from Overture `0f52307d:src/server/pipeline/wave1a-forms.ts`. Pinpoint serves the posting at
 * `/postings/{uuid}` and the application form at `/postings/{uuid}/applications/new`, server-rendered with Rails'
 * `application_form[application][…]` control names, so the form is readable without a browser.
 */

/** Pinpoint's one application form on the applications/new page; two roots fail closed. */
export const PINPOINT_FORM_SELECTOR =
  "form#application-form, form.application-form, form[data-testid='application-form'], form#new_application";

/** Pinpoint's Rails control names, mapped to the labels a person reads. */
export const PINPOINT_LABELS: ReadonlyMap<string, string> = new Map([
  ["application_form[application][first_name]", "First name"],
  ["application_form[application][last_name]", "Last name"],
  ["application_form[application][email]", "Email"],
  ["application_form[application][phone]", "Phone"],
  ["application_form[application][linkedin_url]", "LinkedIn"],
  ["application_form[application][cv]", "Resume"],
  ["application_form[application][cover_letter]", "Cover letter"],
]);

/**
 * Pinpoint serves the posting at `/postings/{uuid}` and the form at
 * `/postings/{uuid}/applications/new`, keeping the locale path segment.
 *
 * @param url A posting or apply URL, absolute.
 * @returns The apply URL, or null when the URL is not a Pinpoint posting.
 */
export function pinpointApplyUrl(url: string) {
  let parsed: URL;

  try {
    parsed = new URL(url);
  } catch {
    return null;
  }

  const segments = parsed.pathname
    .split("/")
    .filter((segment) => segment !== "")
    .map((segment) => decodeURIComponent(segment));

  const postingsIndex = segments.indexOf("postings");
  const id = postingsIndex === -1 ? undefined : segments[postingsIndex + 1];

  if (postingsIndex === -1 || id === undefined) {
    return null;
  }

  const prefix = segments
    .slice(0, postingsIndex)
    .map((segment) => `/${encodeURIComponent(segment)}`)
    .join("");

  return `${parsed.origin}${prefix}/postings/${encodeURIComponent(id)}/applications/new`;
}

/**
 * Reads a Pinpoint application page's form from its server-rendered HTML.
 *
 * @param html The apply page's first HTML response.
 * @returns The form's questions, its signature and the controls it cannot fill.
 */
/**
 * The React components Pinpoint renders for controls Rails does not print itself.
 *
 * The server response carries one `js-react-on-rails-component` JSON block per control; the phone field, the
 * resume upload and every custom question live only in those blocks, so the HTML parse alone cannot see them.
 */
const REACT_COMPONENT =
  /<script type="application\/json" class="js-react-on-rails-component"[^>]*data-component-name="(?<component>[^"]+)"[^>]*>(?<json>[\s\S]*?)<\/script>/giu;

const pinpointComponentSchema = z.looseObject({
  labelText: z.string().nullish(),
  name: z.string().nullish(),
  questionDetails: z
    .looseObject({
      index: z.number().nullish(),
      required: z.boolean().nullish(),
      title: z.string().nullish(),
    })
    .nullish(),
  required: z.boolean().nullish(),
});

const clean = (value: string | null | undefined) =>
  (value ?? "").replaceAll(/\s+/gu, " ").trim();

/**
 * The controls Pinpoint's React components add to the application form.
 *
 * @param html The applications/new response.
 * @returns The questions the HTML parse cannot see, in page order.
 */
export function readPinpointComponents(html: string): PortalQuestion[] {
  const questions: PortalQuestion[] = [];

  for (const match of html.matchAll(REACT_COMPONENT)) {
    const component = match.groups?.["component"] ?? "";
    const json = match.groups?.["json"];

    if (json === undefined) {
      continue;
    }

    const decoded = pinpointComponentSchema.safeParse(
      (() => {
        try {
          const raw: unknown = JSON.parse(json);

          return raw;
        } catch {
          return null;
        }
      })(),
    );

    if (!decoded.success) {
      continue;
    }

    const parsed = decoded.data;

    if (component === "Shared::Form::Phonenumberinput") {
      if (clean(parsed.name) !== "") {
        questions.push({
          fieldName: clean(parsed.name),
          fieldType: "phone",
          label: "Phone",
          options: [],
          required: parsed.required === true,
        });
      }

      continue;
    }

    if (component === "Shared::Form::Filefield") {
      if (clean(parsed.name) !== "") {
        questions.push({
          fieldName: clean(parsed.name),
          fieldType: "file",
          label: clean(parsed.labelText) || "Resume",
          options: [],
          required: parsed.required === true,
        });
      }

      continue;
    }

    const details = parsed.questionDetails;

    if (details === undefined || details === null) {
      continue;
    }

    const { index, title: rawTitle } = details;
    const title = clean(rawTitle);

    if (title === "" || index === undefined || index === null) {
      continue;
    }

    if (component === "Shared::Form::Questions::Boolean") {
      questions.push({
        fieldName: `application_form[application][answers_attributes][${String(index)}][boolean_answer]`,
        fieldType: "radio",
        label: title,
        options: ["Yes", "No"],
        required: details.required === true,
      });

      continue;
    }

    if (
      component === "Shared::Form::Questions::Longtext" ||
      component === "Shared::Form::Questions::Shorttext"
    ) {
      const name = clean(parsed.name);

      if (name === "") {
        continue;
      }

      questions.push({
        fieldName: name,
        fieldType:
          component === "Shared::Form::Questions::Longtext"
            ? "textarea"
            : "text",
        label: title,
        options: [],
        required: details.required === true,
      });
    }
  }

  return questions;
}

/**
 * Reads a Pinpoint application page's form from its server-rendered HTML and React component props.
 *
 * @param html The apply page's first HTML response.
 * @returns The form's questions, its signature and the controls it cannot fill.
 */
export async function readPinpointFormHtml(
  html: string,
): Promise<SignedPortalFormRead> {
  const read = await readPortalFormHtml(html, {
    labels: PINPOINT_LABELS,
    path: "pinpoint_html",
  });

  const seen = new Set(read.questions.map((question) => question.fieldName));

  const questions = [
    ...read.questions.map((question) =>
      question.fieldName === "application[process_information]"
        ? {
            ...question,
            fieldType: "checkbox" as const,
            label: "I agree to the privacy policy and terms",
          }
        : question,
    ),
    ...readPinpointComponents(html).filter(
      (question) => !seen.has(question.fieldName),
    ),
  ];

  return signedPortalFormRead({ ...read, questions });
}

/**
 * Reads a Pinpoint posting's form over HTTP from its application page.
 *
 * @param postingUrl The posting URL.
 * @param fetcher The HTTP function; tests pass a fixture-backed one.
 * @returns The form, or null when the board answered with an error or without a form.
 */
export async function fetchPinpointForm(
  postingUrl: string,
  fetcher: FormFetcher = fetchFormPage,
) {
  const url = pinpointApplyUrl(postingUrl) ?? postingUrl;

  return await readFormOverHttp(url, readPinpointFormHtml, fetcher);
}
