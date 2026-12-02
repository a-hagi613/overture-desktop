/**
 * The answer plan for one form (`docs/SPEC.md` §8 step 4, §2 rule 2).
 *
 * A field is answered in a fixed order: deterministic rules, the built-in catalog, the user's question bank,
 * then one mapping call for the questions none of them knows. The mapping call can only say what a question
 * *is* and which fact answers it; the value always comes from the saved facts, from one of the three whitelisted
 * guesses, or from nothing at all.
 *
 * Nothing here guesses an answer that §8 never allows. A required field the engine cannot answer stays empty
 * and flagged, the card is still built, and approval stays disabled until the person fills it.
 */

import {
  GUESS_WHITELIST,
  guessAnswer,
  guessKeyForQuestion,
  isCountryScopedFactKey,
  isCurrencyScopedFactKey,
  isNeverGuessedQuestion,
} from "@overture/shared/facts";
import type { FactKey, GuessKey } from "@overture/shared/facts";

import { formatFactValue, chooseOption } from "./answer-value.ts";
import { extractJsonArray } from "../ai/client.ts";
import type { AiClient } from "../ai/client.ts";
import { isOptionField, isProseField } from "./form.ts";
import type { FormField } from "./form.ts";
import {
  isStateOrRegionQuestion,
  isTemplateLeftover,
  lookupCatalog,
  mapQuestionByRules,
} from "./question-rules.ts";
import {
  MAPPING_FACT_KEYS,
  mappingFromOutput,
  MODEL_ANSWER_KINDS,
} from "./mapping.ts";
import type { ModelAnswerKind, QuestionMapping } from "./mapping.ts";
import type { QuestionBank } from "./question-bank.ts";
import { z } from "zod";

/** Where an answer came from, using the shared `AnswerSourceSchema` vocabulary (§15). */
export type AnswerSource = "fact" | "bank" | "guess" | "writing" | "user";

/** Why a field has no value. Every reason is shown on the card, never hidden. */
export const BLOCK_REASONS = [
  "missing_fact",
  "option_mismatch",
  "type_mismatch",
  "unknown_required",
  "never_guessed",
  "optional_blank",
  "needs_writing",
] as const;

export type BlockReason = (typeof BLOCK_REASONS)[number];

/** Which stage decided what a question is. */
export type MapperName = "rules" | "catalog" | "bank" | "ai" | "none";

/** One field after planning. The card renders exactly this. */
export interface PlannedField {
  field: FormField;
  kind: ModelAnswerKind;
  factKey: string | null;
  value: string | null;
  source: AnswerSource | null;
  flagged: boolean;
  mapper: MapperName;
  blocked: BlockReason | null;
}

/** A field that needs generated prose (§8 step 5). */
export interface WritingRequest {
  fieldId: string;
  label: string;
  kind: "cover_letter" | "why_us";
  required: boolean;
}

/** The whole plan for one form. */
export interface AnswerPlan {
  fields: PlannedField[];
  needsWriting: WritingRequest[];
  /** True only when every required field has a value: the UI keeps Approve disabled otherwise. */
  approvable: boolean;
  /** True when a new question could not be mapped because no model was available (§8: the step waits). */
  deferred: boolean;
}

/** Reads the user's saved facts, unscoped and per country or currency. */
export interface FactSource {
  get: (key: string) => string | null;
  scoped: (key: string, scope: string) => string | null;
}

/**
 * Builds a fact source over the values P2 loaded from the `facts` table.
 * @param input The unscoped values and the scoped ones, keyed `key:SCOPE`.
 * @returns A source that answers null for every fact the user has not saved.
 */
export function createFactSource(input: {
  values: Readonly<Record<string, string | undefined>>;
  scoped?: ReadonlyMap<string, string>;
}): FactSource {
  const scoped = input.scoped ?? new Map<string, string>();

  return {
    get: (key) => input.values[key] ?? null,
    scoped: (key, scope) => scoped.get(`${key}:${scope.toUpperCase()}`) ?? null,
  };
}

/** One question handed to the mapping call. */
export interface MapperQuestion {
  fieldId: string;
  label: string;
  options: readonly string[];
}

/** The one mapping call of §8 step 4, isolated so tests can answer without a network. */
export interface QuestionMapper {
  map: (
    questions: readonly MapperQuestion[],
  ) => Promise<ReadonlyMap<string, QuestionMapping>>;
}

/** Everything one plan needs. */
export interface AnswerPlanInput {
  fields: readonly FormField[];
  facts: FactSource;
  bank: QuestionBank;
  /** Null when no model is available; new questions then stay unknown and the plan is deferred. */
  mapper: QuestionMapper | null;
  job: { countryCode: string | null; currency: string | null };
  /** The user's year, passed in so the 18-or-older guess is reproducible in tests. */
  currentYear: number;
  guesses: Readonly<Record<GuessKey, boolean>>;
}

/** The mapping prompt. It asks for a kind and a fact key per question, and forbids choosing an answer. */
export const QUESTION_MAPPING_SYSTEM_PROMPT = [
  "You name what each employer application question is, and nothing else.",
  `kind is exactly one of: ${MODEL_ANSWER_KINDS.join(", ")}.`,
  "kind fact means one saved fact answers the question directly.",
  "kind open_text means a free-text answer about motivation, experience or a cover letter.",
  "kind consent means a privacy notice, data-processing acknowledgement or terms acceptance.",
  "kind skip means marketing, messaging opt-ins, newsletters and job alerts.",
  "kind unknown means no fact answers it and it is none of the above.",
  `When kind is fact, fact_key is the one saved fact key that answers it, exactly one of: ${MAPPING_FACT_KEYS.join(", ")}.`,
  "For every other kind, fact_key is an empty string.",
  "You never choose, rank or invent an answer value; the engine answers only from saved facts.",
  'Return only a JSON array with one object per question id, such as [{"id":"q1","kind":"fact","fact_key":"email"}], with no other text.',
].join(" ");

/** How many reply tokens one question may need; the mapping reply is a short object per question. */
const MAPPING_TOKENS_PER_QUESTION = 200;

/** The reply ceiling for one job, so a form with many questions cannot ask for an unbounded answer. */
const MAPPING_MAX_TOKENS = 4000;

const mappingListEntrySchema = z.object({
  id: z.string().min(1),
  kind: z.enum(MODEL_ANSWER_KINDS),
  fact_key: z.string(),
});

/**
 * Builds the user half: one JSON line per question, so every id is exact and unambiguous.
 * @param questions The new questions of one job.
 * @returns The prompt listing every question id, label and option.
 */
function mappingPrompt(questions: readonly MapperQuestion[]): string {
  const lines = questions.map((question) =>
    JSON.stringify({
      id: question.fieldId,
      label: question.label,
      options: question.options.length === 0 ? "free text" : question.options,
    }),
  );

  return [
    "Name every question below. Reply with exactly one entry per id.",
    ...lines,
  ].join("\n");
}

/**
 * The reply ceiling for one job's mapping call.
 * @param count How many questions the call names.
 * @returns About 200 tokens per question, never more than 4000.
 */
function mappingMaxTokens(count: number): number {
  return Math.min(
    MAPPING_MAX_TOKENS,
    Math.max(MAPPING_TOKENS_PER_QUESTION, count * MAPPING_TOKENS_PER_QUESTION),
  );
}

const CURRENCY_IN_TEXT =
  /\b(?<code>EUR|USD|GBP|CHF|CAD|AUD|NZD|SEK|NOK|DKK|PLN|INR|SGD|JPY|BRL|MXN)\b/u;

const ATTESTATION_EXTRA =
  /\b(?:the information|all information).{0,40}\b(?:is|are)\s+(?:accurate|complete|true)\b|\bdouble[- ]check\b/iu;

function isAttestation(label: string): boolean {
  return isNeverGuessedQuestion(label) || ATTESTATION_EXTRA.test(label);
}

function currencyIn(label: string): string | null {
  const match = CURRENCY_IN_TEXT.exec(label);

  return match?.groups?.["code"]?.toUpperCase() ?? null;
}

function scopedValue(
  key: string,
  field: FormField,
  input: AnswerPlanInput,
): string | null {
  if (isCountryScopedFactKey(key)) {
    const country = input.job.countryCode;

    const saved = country === null ? null : input.facts.scoped(key, country);

    return saved ?? input.facts.get(key);
  }

  if (isCurrencyScopedFactKey(key)) {
    const currency = currencyIn(field.label) ?? input.job.currency;

    const saved = currency === null ? null : input.facts.scoped(key, currency);

    return saved ?? input.facts.get(key);
  }

  return input.facts.get(key);
}

function guessFacts(facts: FactSource): Partial<Record<FactKey, string>> {
  const values: Partial<Record<FactKey, string>> = {};

  for (const key of ["legal_name", "birth_year", "how_did_you_hear"] as const) {
    const value = facts.get(key);

    if (value !== null) {
      values[key] = value;
    }
  }

  return values;
}

interface Guess {
  value: string;
  factKey: string | null;
}

function guessedValue(field: FormField, input: AnswerPlanInput): Guess | null {
  const key = guessKeyForQuestion(field.label);

  if (key === null || !input.guesses[key]) {
    return null;
  }

  const answer = guessAnswer(key, guessFacts(input.facts), input.currentYear);

  if (answer === null) {
    return null;
  }

  const rule = GUESS_WHITELIST[key];

  const formatted = formatFactValue({
    field,
    factKey: rule.sourceFact,
    value: answer,
  });

  return formatted === null
    ? null
    : { value: formatted, factKey: rule.sourceFact };
}

const AFFIRMATIVE_CONSENT =
  /\b(?:agree|agreed|acknowledge|consent|accept|understand|confirm|yes)\b/iu;

const NEGATIVE_CONSENT = /\b(?:not|no|never|refuse|decline|disagree)\b/iu;

function consentValue(field: FormField): string | null {
  if (field.options.length === 0) {
    return field.fieldType === "checkbox" ? "Yes" : null;
  }

  const [only] = field.options;

  // A single option is only taken when it is an acknowledgement; one reading "No" is never ticked for the user.
  if (
    field.options.length === 1 &&
    only !== undefined &&
    AFFIRMATIVE_CONSENT.test(only) &&
    !NEGATIVE_CONSENT.test(only)
  ) {
    return only;
  }

  return (
    chooseOption(field.options, "Yes") ??
    chooseOption(field.options, "I agree") ??
    chooseOption(field.options, "I acknowledge")
  );
}

function writingKind(label: string): "cover_letter" | "why_us" {
  return /\bcover letter\b/iu.test(label) ? "cover_letter" : "why_us";
}

function blankField(
  field: FormField,
  kind: ModelAnswerKind,
  factKey: string | null,
  mapper: MapperName,
  blocked: BlockReason,
): PlannedField {
  return {
    field,
    kind,
    factKey,
    value: null,
    source: null,
    flagged: field.required,
    mapper,
    blocked,
  };
}

function answerField(
  field: FormField,
  mapping: QuestionMapping,
  mapper: MapperName,
  input: AnswerPlanInput,
): PlannedField {
  if (field.fieldType === "file") {
    // A file field is filled by the resume or letter P9 uploads from the profile, never by an answer value.
    // It therefore never blocks approval, and it stores no `application_answers` row.
    return {
      field,
      kind: mapping.kind,
      factKey: mapping.factKey,
      value: null,
      source: null,
      flagged: false,
      mapper,
      blocked: null,
    };
  }

  if (isTemplateLeftover(field.label)) {
    return blankField(
      field,
      mapping.kind,
      mapping.factKey,
      mapper,
      "optional_blank",
    );
  }

  if (mapping.kind === "skip") {
    return blankField(field, "skip", null, mapper, "never_guessed");
  }

  if (mapping.kind === "consent") {
    if (isAttestation(field.label)) {
      return blankField(field, "consent", null, mapper, "never_guessed");
    }

    const value = consentValue(field);

    return value === null
      ? blankField(field, "consent", null, mapper, "option_mismatch")
      : {
          field,
          kind: "consent",
          factKey: null,
          value,
          source: "fact",
          flagged: false,
          mapper,
          blocked: null,
        };
  }

  if (mapping.kind === "open_text") {
    // A letter can only answer a text field. Anything else is a question no fact answered, and stays blank.
    return isProseField(field.fieldType)
      ? blankField(field, "open_text", null, mapper, "needs_writing")
      : blankField(field, "unknown", null, mapper, "unknown_required");
  }

  if (mapping.kind === "fact" && mapping.factKey !== null) {
    const saved = scopedValue(mapping.factKey, field, input);

    if (saved !== null) {
      const value = formatFactValue({
        field,
        factKey: mapping.factKey,
        value: saved,
      });

      if (value !== null) {
        return {
          field,
          kind: "fact",
          factKey: mapping.factKey,
          value,
          source: mapper === "bank" ? "bank" : "fact",
          flagged: false,
          mapper,
          blocked: null,
        };
      }

      return blankField(
        field,
        "fact",
        mapping.factKey,
        mapper,
        isOptionField(field.fieldType) ? "option_mismatch" : "type_mismatch",
      );
    }
  }

  const guess = guessedValue(field, input);

  if (guess !== null) {
    return {
      field,
      kind: mapping.kind === "fact" ? "fact" : "unknown",
      factKey: guess.factKey,
      value: guess.value,
      source: "guess",
      flagged: true,
      mapper,
      blocked: null,
    };
  }

  return blankField(
    field,
    mapping.kind === "fact" ? "fact" : "unknown",
    mapping.kind === "fact" ? mapping.factKey : null,
    mapper,
    mapping.kind === "fact" ? "missing_fact" : "unknown_required",
  );
}

interface Decision {
  field: FormField;
  mapping: QuestionMapping;
  mapper: MapperName;
}

/**
 * Reads the mapping reply array, entry by entry.
 *
 * One malformed entry never discards the others: it is skipped like a missing entry, and that question stays
 * unknown. A reply that is not a JSON array yields nothing at all.
 * @param text The reply's text block.
 * @returns Every valid entry, in reply order.
 */
function parseMappingListReply(
  text: string,
): { id: string; mapping: QuestionMapping }[] {
  const json = extractJsonArray(text);

  if (json === null) {
    return [];
  }

  let value: unknown;

  try {
    value = JSON.parse(json);
  } catch {
    return [];
  }

  if (!Array.isArray(value)) {
    return [];
  }

  const entries: { id: string; mapping: QuestionMapping }[] = [];

  for (const item of value) {
    const parsed = mappingListEntrySchema.safeParse(item);

    if (!parsed.success) {
      continue;
    }

    entries.push({
      id: parsed.data.id,
      mapping: mappingFromOutput({
        kind: parsed.data.kind,
        factKey: parsed.data.fact_key === "" ? null : parsed.data.fact_key,
      }),
    });
  }

  return entries;
}

/**
 * The production mapper: one immediate call per job, through the server pass-through.
 * @param ai The AI client.
 * @returns A mapper that returns only the questions the model answered with a valid entry.
 */
export function createAiQuestionMapper(ai: AiClient): QuestionMapper {
  return {
    map: async (questions) => {
      if (questions.length === 0) {
        return new Map<string, QuestionMapping>();
      }

      let text: string;

      try {
        const { text: replyText } = await ai.message({
          purpose: "prep_question",
          maxTokens: mappingMaxTokens(questions.length),
          system: QUESTION_MAPPING_SYSTEM_PROMPT,
          user: mappingPrompt(questions),
        });

        text = replyText;
      } catch {
        // AI unavailable: every question stays unknown, the plan is deferred, and the caller retries later.
        return new Map<string, QuestionMapping>();
      }

      const known = new Set(questions.map((question) => question.fieldId));
      const mappings = new Map<string, QuestionMapping>();

      // A question with no entry, or with an entry that fails validation, stays unknown rather than guessed.
      for (const { id, mapping } of parseMappingListReply(text)) {
        if (known.has(id) && !mappings.has(id)) {
          mappings.set(id, mapping);
        }
      }

      return mappings;
    },
  };
}

/**
 * Keeps a state or region question off the country fact, even when a model or the bank names the country.
 * A state is not the country: the field either takes the saved region or goes to Needs you.
 * @param field The question's field.
 * @param mapping What the mapper decided.
 * @returns The mapping, with `current_country` replaced by `state_region` for a region question.
 */
function withoutCountryForRegion(
  field: FormField,
  mapping: QuestionMapping,
): QuestionMapping {
  return mapping.kind === "fact" &&
    mapping.factKey === "current_country" &&
    isStateOrRegionQuestion(field.label)
    ? { factKey: "state_region", kind: "fact" }
    : mapping;
}

/**
 * Plans every field of one form.
 *
 * @param input The form, the saved facts, the bank, the optional mapper and the job's country.
 * @returns The plan, including which fields still need the user or a letter.
 */
export async function answerPlan(input: AnswerPlanInput): Promise<AnswerPlan> {
  const decisions: Decision[] = [];
  const pending: MapperQuestion[] = [];

  for (const field of input.fields) {
    const ruleMapping = mapQuestionByRules(field.label, field.fieldName);
    const mapping = ruleMapping ?? lookupCatalog(field.label);

    if (mapping !== null) {
      decisions.push({
        field,
        mapping,
        mapper: ruleMapping === null ? "catalog" : "rules",
      });
      continue;
    }

    const remembered = input.bank.lookup(field.label);

    if (remembered !== null) {
      decisions.push({
        field,
        mapping: { kind: remembered.kind, factKey: remembered.factKey },
        mapper: "bank",
      });
      continue;
    }

    pending.push({
      fieldId: field.fieldId,
      label: field.label,
      options: field.options,
    });
    decisions.push({
      field,
      mapping: { kind: "unknown", factKey: null },
      mapper: "none",
    });
  }

  let deferred = false;

  if (pending.length > 0) {
    if (input.mapper === null) {
      deferred = true;
    } else {
      let mapped: ReadonlyMap<string, QuestionMapping>;

      try {
        mapped = await input.mapper.map(pending);
      } catch {
        mapped = new Map<string, QuestionMapping>();
      }

      const answered = new Map<string, QuestionMapping>();

      for (const [index, decision] of decisions.entries()) {
        // Only a question no rule, catalog or bank decided may take a model mapping.
        const mapping =
          decision.mapper === "none"
            ? mapped.get(decision.field.fieldId)
            : undefined;

        if (mapping !== undefined) {
          const validated = mappingFromOutput(mapping);

          decisions[index] = {
            field: decision.field,
            mapping: validated,
            mapper: "ai",
          };
          answered.set(decision.field.fieldId, validated);
        }
      }

      for (const question of pending) {
        const mapping = answered.get(question.fieldId);

        if (mapping === undefined) {
          deferred = true;
        } else {
          input.bank.remember(question.label, {
            kind: mapping.kind,
            factKey: mapping.factKey,
          });
        }
      }
    }
  }

  const planned: PlannedField[] = [];
  const needsWriting: WritingRequest[] = [];

  for (const decision of decisions) {
    const mapping = withoutCountryForRegion(decision.field, decision.mapping);

    const plannedField = answerField(
      decision.field,
      mapping,
      decision.mapper,
      input,
    );

    if (
      mapping.kind === "open_text" &&
      isProseField(decision.field.fieldType)
    ) {
      needsWriting.push({
        fieldId: decision.field.fieldId,
        label: decision.field.label,
        kind: writingKind(decision.field.label),
        required: decision.field.required,
      });
    }

    planned.push(plannedField);
  }

  const approvable = planned.every(
    (field) => !field.field.required || field.value !== null,
  );

  return { fields: planned, needsWriting, approvable, deferred };
}
