import { useQuery } from "@tanstack/react-query";
import { z } from "zod";

import { copy } from "../../lib/copy.ts";
import { engineClient } from "../../lib/engine.ts";
import { useStartOnboarding } from "../../lib/onboarding-api.ts";
import { Button } from "../ui/button.tsx";
import { Card } from "../ui/card.tsx";
import { LoadingNote } from "./loading-note.tsx";

/**
 * One job in the preview. PENDING CONTRACT: the match preview route is not yet in `/shared` (see onboarding-api.ts).
 */
const MatchPreviewSchema = z.object({
  matches: z.array(
    z.object({
      id: z.string().min(1),
      title: z.string().min(1),
      company: z.string().min(1),
      place: z.string().nullable(),
      score: z.number().nullable(),
    }),
  ),
});

/**
 * Step 5: the first matching jobs, in order, then Start. Start saves the search and begins the first prep run.
 * There is no plan or payment step: plans are set by invite (`docs/SPEC.md` §7.0).
 * @param props Called after Start succeeds.
 * @param props.onStarted Called after Start succeeds.
 * @returns The preview list and the Start button.
 */
export function MatchesStep({ onStarted }: { onStarted: () => void }) {
  const preview = useQuery({
    queryKey: ["matches", "preview"],
    queryFn: async () =>
      engineClient().request(
        "GET",
        "/api/v1/matches/preview",
        MatchPreviewSchema,
      ),
  });

  const start = useStartOnboarding();

  if (preview.isPending) {
    return <LoadingNote label={copy.loading.matches} />;
  }

  if (preview.isError) {
    return (
      <p className="text-sm text-need" role="alert">
        {copy.matches.previewFailed}
      </p>
    );
  }

  return (
    <div className="space-y-6">
      <Card ariaLabelledBy="preview-title" className="p-0">
        <h2
          className="border-b border-border px-6 py-4 font-sans text-panel-title font-semibold"
          id="preview-title"
        >
          {copy.matches.heading}
        </h2>
        {preview.data.matches.length === 0 ? (
          <p className="px-6 py-5 text-sm text-muted-foreground">
            {copy.matches.empty}
          </p>
        ) : (
          <ol className="divide-y divide-border">
            {preview.data.matches.map((match, index) => (
              <li
                className="flex items-baseline justify-between gap-4 px-6 py-4"
                key={match.id}
              >
                <div>
                  <p className="font-sans font-semibold">
                    <span className="mr-2 font-mono text-xs text-muted-foreground">{`${String(index + 1)}.`}</span>
                    {match.title}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {match.place === null
                      ? match.company
                      : `${match.company} · ${match.place}`}
                  </p>
                </div>
                {match.score === null ? null : (
                  <span className="font-mono text-xs tabular-nums text-muted-foreground">
                    {copy.matches.score(Math.round(match.score))}
                  </span>
                )}
              </li>
            ))}
          </ol>
        )}
      </Card>
      {start.isError ? (
        <p className="text-sm text-need" role="alert">
          {copy.matches.startFailed}
        </p>
      ) : null}
      <div className="flex justify-end">
        <Button
          disabled={start.isPending}
          onClick={() => {
            start.mutate(undefined, { onSuccess: onStarted });
          }}
          size="lg"
          testId="start-search"
        >
          {start.isPending ? copy.matches.starting : copy.matches.start}
        </Button>
      </div>
    </div>
  );
}
