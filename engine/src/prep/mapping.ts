/**
 * What a question *is*, as the mapping call is allowed to tell us (`docs/SPEC.md` §8 step 4).
 *
 * A mapping is a kind and, for a fact question, a fact key. The model never returns an answer value, and this
 * module is where that promise is enforced: `mappingFromOutput` reads only those two fields and drops everything
 * else, and a fact key outside `FACT_KEYS` becomes `unknown`.
 */

import { isFactKey } from "@overture/shared/facts";

/** The kinds a mapping call may choose. Nothing else is accepted. */
export const MODEL_ANSWER_KINDS = [
  "fact",
  "open_text",
  "consent",
  "skip",
  "unknown",
] as const;

export type ModelAnswerKind = (typeof MODEL_ANSWER_KINDS)[number];

/** What one question is, and which fact answers it. */
export interface QuestionMapping {
  kind: ModelAnswerKind;
  factKey: string | null;
}

/** The mapping kinds a caller may decide on its own (rules, catalog, bank). */
export type MappingKind = ModelAnswerKind;

/**
 * Validates a fact key a mapping names.
 * @param key The key the mapping returned.
 * @returns The key when it is one of `FACT_KEYS`.
 */
export function knownFactKey(key: string): string | null {
  return isFactKey(key) ? key : null;
}

/**
 * Turns a raw mapping reply into a mapping, rejecting any fact key this build does not know.
 * @param output The kind and fact key a model returned.
 * @returns The mapping, with `unknown` for an unusable fact key.
 */
export function mappingFromOutput(output: {
  kind: ModelAnswerKind;
  factKey: string | null;
}): QuestionMapping {
  if (output.kind !== "fact") {
    return { kind: output.kind, factKey: null };
  }

  const factKey = knownFactKey(output.factKey ?? "");

  return factKey === null
    ? { kind: "unknown", factKey: null }
    : { kind: "fact", factKey };
}

/** The fact keys the mapping prompt offers, in the order `FACT_KEYS` lists them. */
export { FACT_KEYS as MAPPING_FACT_KEYS } from "@overture/shared/facts";
