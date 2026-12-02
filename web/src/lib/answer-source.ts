import type { ApplicationAnswer } from "@overture/shared";

import { trackerCopy } from "./tracker-copy.ts";

export interface AnswerSource {
  label: string;
  variant: "solid" | "dashed";
}

/**
 * Where an answer came from, shown as the chip under it (Overture `board-answers.tsx`, `0f52307d`). Saved facts and
 * the question bank read as solid; typed, guessed and unanswered ones read as dashed.
 * @param answer One answer of the application.
 * @returns The chip's label and style.
 */
const SOURCE_CHIPS: Record<ApplicationAnswer["source"], AnswerSource> = {
  bank: { label: trackerCopy.answers.fromSaved, variant: "solid" },
  blank: { label: trackerCopy.answers.notAnswered, variant: "dashed" },
  fact: { label: trackerCopy.answers.fromSaved, variant: "solid" },
  guess: { label: trackerCopy.answers.guessed, variant: "dashed" },
  user: { label: trackerCopy.answers.typedHere, variant: "dashed" },
  writing: { label: trackerCopy.answers.fromResume, variant: "solid" },
};

/**
 * Where an answer came from, shown as the chip under it (Overture `board-answers.tsx`, `0f52307d`). Saved facts and
 * the question bank read as solid; typed, guessed and unanswered ones read as dashed. The record is keyed by every
 * source, so a new source fails the type check until it has a chip.
 * @param answer One answer of the application.
 * @returns The chip's label and style.
 */
export function answerSource(
  answer: Pick<ApplicationAnswer, "source">,
): AnswerSource {
  return SOURCE_CHIPS[answer.source];
}
