import { FACT_KEYS, factLabels } from "@overture/shared";
import type { FactKey } from "@overture/shared";

import { copy } from "../../lib/copy.ts";
import type { ResumeReview } from "../../lib/onboarding-api.ts";
import { Card } from "../ui/card.tsx";

/**
 * What the reader found: the facts, then the numbered lines.
 * @param props The review from the engine.
 * @param props.review The review from the engine.
 * @returns The facts list and the numbered resume lines.
 */
export function ResumeReviewCard({ review }: { review: ResumeReview }) {
  const facts = FACT_KEYS.flatMap((key): [FactKey, string][] => {
    const value = review.facts[key];

    return value === undefined || value.length === 0 ? [] : [[key, value]];
  });

  return (
    <div className="grid gap-6 md:grid-cols-2">
      <Card ariaLabelledBy="facts-title" className="space-y-3 p-6">
        <h3
          className="font-sans text-panel-title font-semibold"
          id="facts-title"
        >
          {copy.resume.factsHeading}
        </h3>
        {facts.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {copy.resume.factsEmpty}
          </p>
        ) : (
          <dl className="space-y-2 text-sm">
            {facts.map(([key, value]) => (
              <div className="grid grid-cols-[9rem_1fr] gap-2" key={key}>
                <dt className="text-muted-foreground">{factLabels[key]}</dt>
                <dd className="break-words font-medium">{value}</dd>
              </div>
            ))}
          </dl>
        )}
      </Card>
      <Card ariaLabelledBy="lines-title" className="space-y-3 p-6">
        <h3
          className="font-sans text-panel-title font-semibold"
          id="lines-title"
        >
          {copy.resume.linesHeading}
        </h3>
        <ol className="list-decimal space-y-2 pl-5 text-sm leading-relaxed">
          {review.lines.map((line, index) => (
            <li key={`${String(index)}-${line}`}>{line}</li>
          ))}
        </ol>
      </Card>
    </div>
  );
}
