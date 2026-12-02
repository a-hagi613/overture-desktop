/**
 * Card content rules for one-at-a-time review (`docs/SPEC.md` §9, §2.1, §8).
 *
 * Pure functions only, so the review screen, the keyboard handler and the tests all share one definition of
 * what must be shown first and when Approve may be pressed.
 */

import type { ApplicationAnswer } from "@overture/shared";

/**
 * An answer as the card shows it. `required` is the engine's flag for "must be filled before approval"; `fieldType`
 * is `file` for an upload field, which the card asks for as a file instead of a text box.
 */
export type ReviewAnswer = ApplicationAnswer & { required: boolean };

export interface CardSections {
  /** ⚠️ guesses and required fields still empty. Shown at the top, always expanded. */
  attention: ReviewAnswer[];
  /** Work authorization, salary, location, start date. */
  key: ReviewAnswer[];
  /** Everything else, collapsed by default. */
  rest: ReviewAnswer[];
}

const KEY_FIELD_PATTERN =
  /work\s+authori[sz]ation|authori[sz]ed\s+to\s+work|sponsor|salary|compensation|location|\bcity\b|relocat|start\s+date|availability/iu;

/**
 * Whether a required answer has no usable value.
 * @param answer One answer as shown on the card.
 * @returns True when the answer is required and its value is blank after trimming.
 */
export function isEmptyRequired(answer: ReviewAnswer): boolean {
  return answer.required && answer.value.trim().length === 0;
}

/**
 * Whether an answer is an upload field.
 * @param answer One answer as shown on the card.
 * @returns True for a file field.
 */
export function isFileAnswer(answer: ReviewAnswer): boolean {
  return answer.fieldType === "file";
}

/**
 * The required answers that are still blank.
 * @param answers Every answer on the card.
 * @returns The answers that block Approve, in card order.
 */
export function emptyRequiredAnswers(
  answers: readonly ReviewAnswer[],
): ReviewAnswer[] {
  return answers.filter((answer) => isEmptyRequired(answer));
}

/**
 * Whether Approve may be pressed (`docs/SPEC.md` §9: disabled while any required field is empty).
 * @param answers Every answer on the card.
 * @returns True only when no required answer is blank.
 */
export function canApprove(answers: readonly ReviewAnswer[]): boolean {
  return emptyRequiredAnswers(answers).length === 0;
}

/**
 * Splits the answers into the three card zones in the order §9 requires. An answer lands in exactly one zone.
 * @param answers Every answer on the card, in the order the engine sent them.
 * @returns The attention, key and rest zones, each keeping the engine's order.
 */
export function groupCardSections(
  answers: readonly ReviewAnswer[],
): CardSections {
  const sections: CardSections = { attention: [], key: [], rest: [] };

  for (const answer of answers) {
    if (answer.flagged || isEmptyRequired(answer)) {
      sections.attention.push(answer);
    } else if (KEY_FIELD_PATTERN.test(answer.label)) {
      sections.key.push(answer);
    } else {
      sections.rest.push(answer);
    }
  }

  return sections;
}
