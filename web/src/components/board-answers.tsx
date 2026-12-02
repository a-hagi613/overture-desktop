import type { ApplicationDetail } from "@overture/shared";

import { answerSource } from "../lib/answer-source.ts";
import { trackerCopy } from "../lib/tracker-copy.ts";
import { SourceChip } from "./source-chip.tsx";
import { dsEyebrow } from "./ui/ds.ts";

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
