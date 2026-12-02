/**
 * What the Ready screen shows for one application, derived from the engine's detail (`docs/SPEC.md` §9).
 *
 * Pure functions only. The engine has no "plan" object like Overture's, so the card is built from the detail's
 * answers and documents. Nothing here invents text: every line shown is an answer or a document the engine holds.
 */

import type {
  ApplicationDetail,
  ApplicationDocument,
  ApplicationSummary,
} from "@overture/shared";

import { cardAnswers } from "./p7-api.ts";
import type { ReviewAnswer } from "./review-card.ts";

/** One written block on the card: a drafted answer or a cover letter / "why us" document. */
export interface ReadyWritten {
  coverLetter: boolean;
  key: string;
  label: string;
  text: string;
}

/** The answers as the Ready card splits them: written text first, then prepared (saved or factual) answers. */
export interface ReadySections {
  hasGeneratedProse: boolean;
  /** Required answers with no value; Send stays disabled while there is any (`docs/SPEC.md` §8). */
  emptyRequired: number;
  saved: ReviewAnswer[];
  written: ReadyWritten[];
}

/**
 * Splits one application's answers and documents into the card's sections.
 * @param detail The application detail from the engine.
 * @param labels The copy for the two document kinds the card shows.
 * @param labels.coverLetter The label for a cover letter document.
 * @param labels.whyUs The label for a "why us" document.
 * @returns The sections the card and the drawer render.
 */
export function readySections(
  detail: ApplicationDetail,
  labels: { coverLetter: string; whyUs: string },
): ReadySections {
  const answers = cardAnswers(detail);

  const writtenAnswers: ReadyWritten[] = answers
    .filter(
      (answer) => answer.source === "writing" && answer.value.trim().length > 0,
    )
    .map((answer) => ({
      coverLetter: false,
      key: `answer-${answer.fieldId}`,
      label: answer.label,
      text: answer.value,
    }));

  const documents: ReadyWritten[] = detail.documents
    .filter(
      (document) =>
        document.kind === "cover_letter" || document.kind === "why_us",
    )
    .map((document) => documentBlock(document, labels));

  const written = [...writtenAnswers, ...documents];

  return {
    hasGeneratedProse: written.length > 0,
    emptyRequired: answers.filter(
      (answer) => answer.required && answer.value.trim().length === 0,
    ).length,
    saved: answers.filter((answer) => answer.source !== "writing"),
    written,
  };
}

function documentBlock(
  document: ApplicationDocument,
  labels: { coverLetter: string; whyUs: string },
): ReadyWritten {
  const isCoverLetter = document.kind === "cover_letter";

  return {
    coverLetter: isCoverLetter,
    key: `document-${document.kind}`,
    label: isCoverLetter ? labels.coverLetter : labels.whyUs,
    text: document.body,
  };
}

/** Where a saved answer came from, as the source tag names it. */
export type ReadySourceKind =
  "yours" | "drafted" | "guessed" | "saved" | "empty";

/**
 * @param answer One answer as shown on the card.
 * @returns The source tag kind for the answer.
 */
export function readySourceKind(answer: ReviewAnswer): ReadySourceKind {
  if (answer.value.trim().length === 0 && answer.required) {
    return "empty";
  }

  switch (answer.source) {
    case "user": {
      return "yours";
    }

    case "writing": {
      return "drafted";
    }

    case "guess": {
      return "guessed";
    }

    default: {
      return "saved";
    }
  }
}

/**
 * The status line under a row: whether any text was newly written for this application.
 * @param sections The card's sections, or null while the detail is still loading.
 * @returns The badge variant and label, or null when there is nothing to say yet.
 */
export function readyProseStatus(sections: ReadySections | null) {
  if (sections === null) {
    return null;
  }

  return sections.hasGeneratedProse
    ? { variant: "secondary" as const, label: "Newly written" }
    : { variant: "ok" as const, label: "Saved answers only" };
}

/**
 * The number of prepared answers shown for a row.
 * @param detail The application detail, or null while loading.
 * @returns How many answers the card lists.
 */
export function readyAnswerCount(
  detail: ApplicationDetail | null,
): number | null {
  return detail === null ? null : detail.answers.length;
}

/**
 * Builds the one-line summary of a summary row's place, as Overture's company line shows it.
 * @param summary The application summary.
 * @returns The company line.
 */
export function readyCompanyLine(summary: ApplicationSummary): string {
  return summary.place === null
    ? summary.company
    : `${summary.company} · ${summary.place}`;
}
