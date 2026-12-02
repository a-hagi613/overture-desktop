/**
 * The form vocabulary the Greenhouse filler and verifier share (`docs/SPEC.md` §10.4).
 *
 * Prep (P4) owns the canonical field types and mapping kinds, so the adapter re-exports them instead of keeping
 * a second list that could drift from the planner's.
 */

export type {
  FormFieldType as QuestionFieldType,
  FormField,
  FORM_FIELD_TYPES,
} from "../../../prep/form.ts";

export type { ModelAnswerKind as AnswerKind } from "../../../prep/mapping.ts";
