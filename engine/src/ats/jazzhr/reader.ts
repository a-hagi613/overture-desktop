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
 * The JazzHR HTTP reader (`docs/SPEC.md` §7.3, §8 step 2).
 *
 * Ported from Overture `0f52307d:src/server/pipeline/hosted-form.ts`. JazzHR serves its application form in the
 * first HTML response of the posting's `/apply/{token}/{slug}` page, with the employer's own labels on the
 * `resumator-*` controls, so the form is readable without a browser.
 */

/** JazzHR's application form: the classic, live and data-testid layouts. No bare `form` fallback. */
export const JAZZHR_FORM_SELECTOR =
  "form#application-form, form[data-testid='application-form'], form#form_submit_new_resume";

/** The control names JazzHR never treats as questions. */
const SKIPPED_NAMES: ReadonlySet<string> = new Set([
  "form_id",
  "dv_deputy",
  "uploaded-file",
  "MAX_FILE_SIZE",
  "resumator-subdomain-value",
  "resumator-tags-value",
  "resumator-sfdc-id",
  "resumator-application-id",
  "resumator-job-value",
  "resumator-source-value",
  "resumator-recruiter-value",
  "resumator-eeo_gender-value",
  "resumator-eeo_race-value",
  "resumator-eeoc_disability_date-value",
  "resumator-eeoc_disability_signature-value",
  "resumator-eeoc_disability-value",
  "resumator-eeoc_veteran-value",
]);

/**
 * Reads a JazzHR application page's form from its server-rendered HTML.
 *
 * JazzHR renders a yes/no questionnaire as a hidden value control (`resumator-questionnaire[<id>]`) plus a pair
 * of checkboxes (`resumator-checkbox-<id>-1` / `-2`). The parser sees the two checkboxes, not the question; this
 * groups them back into one radio control named after the hidden value control, with the question's own label.
 *
 * @param html The apply page's first HTML response.
 * @returns The form's questions, its signature and the controls it cannot fill.
 */
export async function readJazzhrFormHtml(
  html: string,
): Promise<SignedPortalFormRead> {
  const read = await readPortalFormHtml(html, {
    path: "jazzhr_html",
    skipNames: SKIPPED_NAMES,
  });

  return signedPortalFormRead({
    ...read,
    questions: groupJazzhrCheckboxes(read.questions, html),
  });
}

/** One yes/no question JazzHR renders as a hidden value plus two checkboxes. */
interface JazzhrCheckboxGroup {
  id: string;
  label: string;
  options: string[];
  required: boolean;
  position: number;
}

const JAZZHR_CHECKBOX = /^resumator-checkbox-(?<id>\d+)-(?<option>\d+)$/u;

const JAZZHR_QUESTION_LABEL =
  /<label[^>]*for=["']resumator-questionnaire-q(?<id>\d+)["'][^>]*>(?<label>[\s\S]*?)<\/label>/giu;

const cleanHtmlText = (raw: string) =>
  raw
    .replaceAll(/<[^>]*>/gu, " ")
    .replaceAll("&quot;", '"')
    .replaceAll(/&#39;|&apos;/gu, "'")
    .replaceAll("&amp;", "&")
    .replaceAll(/\s*\*/gu, "")
    .replaceAll(/\s+/gu, " ")
    .trim();

function jazzhrQuestionLabels(rawHtml: string) {
  const labels = new Map<string, { label: string; required: boolean }>();

  for (const match of rawHtml.matchAll(JAZZHR_QUESTION_LABEL)) {
    const id = match.groups?.["id"] ?? "";
    const block = match.groups?.["label"] ?? "";

    if (id !== "") {
      labels.set(id, {
        label: cleanHtmlText(block),
        required: /class=["'][^"']*asterisk/iu.test(block),
      });
    }
  }

  return labels;
}

/**
 * Replaces a JazzHR checkbox pair with the one question the page asks.
 *
 * @param questions The parser's controls, in page order.
 * @param rawHtml The page, for the question labels the parser cannot see.
 * @returns The controls with each yes/no pair grouped into one radio.
 */
function groupJazzhrCheckboxes(
  questions: readonly PortalQuestion[],
  rawHtml: string,
): PortalQuestion[] {
  const labels = jazzhrQuestionLabels(rawHtml);
  const groups = new Map<string, JazzhrCheckboxGroup>();

  for (const [position, question] of questions.entries()) {
    const match = JAZZHR_CHECKBOX.exec(question.fieldName);

    if (match?.groups === undefined) {
      continue;
    }

    const { id, option } = match.groups;

    if (id === undefined) {
      continue;
    }

    const current = groups.get(id) ?? {
      id,
      label: labels.get(id)?.label ?? "",
      options: [],
      position,
      required: labels.get(id)?.required === true,
    };

    current.options[Number(option ?? "0") - 1] = question.label;
    groups.set(id, current);
  }

  if (groups.size === 0) {
    return [...questions];
  }

  const groupedNames = new Set(
    questions.flatMap((question) =>
      JAZZHR_CHECKBOX.test(question.fieldName) ? [question.fieldName] : [],
    ),
  );

  const result: PortalQuestion[] = [];

  for (const [position, question] of questions.entries()) {
    const group = [...groups.values()].find(
      (candidate) => candidate.position === position,
    );

    if (group !== undefined) {
      result.push({
        fieldName: `resumator-questionnaire[${group.id}]`,
        fieldType: "radio",
        label: group.label === "" ? `Question ${group.id}` : group.label,
        options:
          group.options.length > 0
            ? group.options.filter(Boolean)
            : ["Yes", "No"],
        required: group.required,
      });

      continue;
    }

    if (!groupedNames.has(question.fieldName)) {
      result.push(question);
    }
  }

  return result;
}

/**
 * Reads a JazzHR posting's form over HTTP.
 *
 * @param postingUrl The posting's apply URL.
 * @param fetcher The HTTP function; tests pass a fixture-backed one.
 * @returns The form, or null when the board answered with an error or without a form.
 */
export async function fetchJazzhrForm(
  postingUrl: string,
  fetcher: FormFetcher = fetchFormPage,
) {
  return await readFormOverHttp(postingUrl, readJazzhrFormHtml, fetcher);
}
