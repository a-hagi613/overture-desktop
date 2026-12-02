import type { ApplicationAnswer, ApplicationDetail } from "@overture/shared";

import { trackerCopy } from "../lib/tracker-copy.ts";
import { SourceChip } from "./source-chip.tsx";
import { dsEyebrow } from "./ui/ds.ts";

function answerSource(answer: ApplicationAnswer) {
  switch (answer.source) {
    case "fact":
    case "bank": {
      return {
        label: trackerCopy.answers.fromSaved,
        variant: "solid" as const,
      };
    }

    case "writing": {
      return {
        label: trackerCopy.answers.fromResume,
        variant: "solid" as const,
      };
    }

    case "guess": {
      return { label: trackerCopy.answers.guessed, variant: "dashed" as const };
    }

    case "blank": {
      return {
        label: trackerCopy.answers.notAnswered,
        variant: "dashed" as const,
      };
    }

    default: {
      return {
        label: trackerCopy.answers.typedHere,
        variant: "dashed" as const,
      };
    }
  }
}

/**
 * The sheet's Answers tab (Overture `board-answers.tsx`, `0f52307d`): each question the form asked, its answer, and
 * where the answer came from.
 * @param props The application detail.
 * @param props.detail The application the sheet shows.
 * @returns The answers.
 */
export function BoardAnswers({ detail }: { detail: ApplicationDetail }) {
  if (detail.answers.length === 0) {
    return (
      <p className="pt-5 text-sm text-muted-foreground">
        {trackerCopy.answers.empty}
      </p>
    );
  }

  return (
    <section className="pt-5" aria-label={trackerCopy.tabs.answers}>
      <ul className="mt-1 list-none">
        {detail.answers.map((answer) => {
          const source = answerSource(answer);

          return (
            <li
              className="border-b border-border py-3.5 first:pt-0 last:border-0 last:pb-0"
              key={answer.fieldId}
            >
              <p className={dsEyebrow}>{answer.label}</p>
              <p className="mt-1 break-words font-serif text-card-title leading-snug text-foreground">
                {answer.value === "" ? "—" : answer.value}
              </p>
              <div className="mt-2">
                <SourceChip variant={source.variant}>{source.label}</SourceChip>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
