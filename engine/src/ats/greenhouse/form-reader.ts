/**
 * The Greenhouse HTTP form reader (`docs/SPEC.md` §8 step 2, §7.3).
 *
 * Prep reads the hosted form's question metadata from `boards-api.greenhouse.io` before any browser opens, so a
 * card is built from the same fields the filler will see. The browser read is only a later fallback.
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
} from "./reader.ts";
import type { GreenhouseFetcher } from "./reader.ts";

/**
 * Builds the form plan from one board's question set.
 * @param questions The flattened Greenhouse questions, in board order.
 * @returns The plan Prep answers.
 */
export function greenhouseFormPlan(
  questions: ReturnType<typeof flattenGreenhouseQuestions>,
): FormPlan {
  const seen = new Map<string, number>();
  const fields: FormField[] = [];

  for (const [position, question] of questions.entries()) {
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
      position,
      required: question.required,
    });
  }

  return { fields, readPath: "greenhouse_questions_api" };
}

/**
 * Builds the HTTP form reader for Greenhouse.
 * @param fetcher The HTTP reader; defaults to the live board API.
 * @param origin The API origin; defaults to the live origin.
 * @returns A reader Prep can call for one `(tenant, postingId)`.
 */
export function createGreenhouseFormReader(
  fetcher?: GreenhouseFetcher,
  origin?: string,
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

      const plan = greenhouseFormPlan(flattenGreenhouseQuestions(set));

      return plan.fields.length === 0
        ? {
            detail: "the Greenhouse form has no fillable fields",
            kind: "unavailable",
          }
        : { kind: "questions", plan };
    },
  };
}
