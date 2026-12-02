/**
 * The Greenhouse HTTP form reader (`docs/SPEC.md` §8 step 2, §7.3).
 *
 * Prep reads the hosted form's question metadata from `boards-api.greenhouse.io` before any browser opens, so a
 * card is built from the same fields the filler will see. The browser read is only a later fallback.
 *
 * The questions API does not describe the standard candidate controls every board renders, so the reader also
 * fetches the hosted page's HTML once (no browser, no JavaScript) to pick up the required location picker. A
 * page that cannot be read leaves the plan exactly as the API described it.
 */

import type {
  FormField,
  FormPlan,
  FormReader,
  FormRead,
} from "../../prep/form.ts";
import {
  fetchGreenhouseQuestions,
  flattenGreenhouseQuestions,
  greenhouseHostedFields,
} from "./reader.ts";
import type {
  GreenhouseFetcher,
  GreenhouseHostedField,
  GreenhouseQuestionSet,
} from "./reader.ts";

/**
 * Reads one hosted form page as HTML. Tests inject a fixture; production uses the public board host.
 */
export type GreenhouseHtmlFetcher = (
  url: string,
) => Promise<{ status: number; text: string }>;

/** The fields every live board renders before the employer's own questions. */
const STANDARD_FIELD_NAMES = [
  "first_name",
  "last_name",
  "preferred_name",
  "email",
  "phone",
] as const;

/**
 * Builds the form plan from one board's question set.
 *
 * A hosted location control is inserted where the page shows it: after the candidate's own details and before
 * the employer's questions.
 *
 * @param questions The flattened Greenhouse questions, in board order.
 * @param hosted The standard controls read from the hosted page, when it could be read.
 * @returns The plan Prep answers.
 */
export function greenhouseFormPlan(
  questions: ReturnType<typeof flattenGreenhouseQuestions>,
  hosted: readonly GreenhouseHostedField[] = [],
): FormPlan {
  const seen = new Map<string, number>();
  const fields: FormField[] = [];

  const add = (question: (typeof questions)[number]) => {
    const count = (seen.get(question.fieldName) ?? 0) + 1;

    seen.set(question.fieldName, count);

    fields.push({
      fieldId:
        count === 1
          ? question.fieldName
          : `${question.fieldName}#${String(count)}`,
      fieldName: question.fieldName,
      fieldType: question.fieldType,
      label: question.label,
      options: question.options,
      position: fields.length,
      required: question.required,
    });
  };

  const standardNames: readonly string[] = STANDARD_FIELD_NAMES;
  let lastStandardIndex = -1;

  for (const [index, question] of questions.entries()) {
    if (standardNames.includes(question.fieldName)) {
      lastStandardIndex = index;
    }
  }

  for (const [index, question] of questions.entries()) {
    add(question);

    if (index === lastStandardIndex) {
      for (const field of hosted) {
        add({ ...field, options: [] });
      }
    }
  }

  if (lastStandardIndex === -1) {
    for (const field of hosted) {
      add({ ...field, options: [] });
    }
  }

  return { fields, readPath: "greenhouse_questions_api" };
}

const defaultHtmlFetcher: GreenhouseHtmlFetcher = async (url) => {
  const response = await fetch(url, {
    headers: { accept: "text/html" },
  });

  return { status: response.status, text: await response.text() };
};

/**
 * The hosted page URLs worth reading, in order.
 *
 * `absolute_url` on a posting can point at the employer's own careers page (Databricks does), so only a
 * Greenhouse host is trusted from it; otherwise the public board hosts are tried, US first and then EU.
 *
 * @param set The parsed question set.
 * @param boardToken The board token.
 * @param postingId The Greenhouse posting id.
 * @returns Absolute URLs to try until one answers.
 */
function hostedPageUrls(
  set: GreenhouseQuestionSet,
  boardToken: string,
  postingId: string,
): string[] {
  const query = new URLSearchParams({ for: boardToken, token: postingId });
  const path = `/embed/job_app?${query.toString()}`;
  const origins: string[] = [];

  if (set.absoluteUrl !== null) {
    const postingHost = new URL(set.absoluteUrl);

    if (/(?:^|\.)greenhouse\.io$/u.test(postingHost.hostname)) {
      origins.push(postingHost.origin);
    }
  }

  for (const origin of [
    "https://job-boards.greenhouse.io",
    "https://job-boards.eu.greenhouse.io",
  ]) {
    if (!origins.includes(origin)) {
      origins.push(origin);
    }
  }

  return origins.map((origin) => `${origin}${path}`);
}

/**
 * Builds the HTTP form reader for Greenhouse.
 * @param fetcher The HTTP reader; defaults to the live board API.
 * @param origin The API origin; defaults to the live origin.
 * @param htmlFetcher The hosted-page reader; defaults to the live board page.
 * @returns A reader Prep can call for one `(tenant, postingId)`.
 */
export function createGreenhouseFormReader(
  fetcher?: GreenhouseFetcher,
  origin?: string,
  htmlFetcher: GreenhouseHtmlFetcher = defaultHtmlFetcher,
): FormReader {
  return {
    read: async (input): Promise<FormRead> => {
      const set = await fetchGreenhouseQuestions(
        input.tenant,
        input.postingId,
        fetcher,
        origin,
      );

      if (set === null) {
        return {
          detail: "the Greenhouse posting is gone",
          kind: "unavailable",
        };
      }

      const urls = hostedPageUrls(set, input.tenant, input.postingId);

      const readHosted = async (
        index: number,
      ): Promise<GreenhouseHostedField[]> => {
        const url = urls[index];

        if (url === undefined) {
          return [];
        }

        try {
          const page = await htmlFetcher(url);

          if (page.status !== 200) {
            return await readHosted(index + 1);
          }

          return greenhouseHostedFields(page.text);
        } catch {
          return await readHosted(index + 1);
        }
      };

      const hosted = await readHosted(0);

      const plan = greenhouseFormPlan(flattenGreenhouseQuestions(set), hosted);

      return plan.fields.length === 0
        ? {
            detail: "the Greenhouse form has no fillable fields",
            kind: "unavailable",
          }
        : { kind: "questions", plan };
    },
  };
}
