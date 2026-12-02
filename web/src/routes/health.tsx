import { useState } from "react";

import type { HealthResponse } from "@overture/shared";

import { PageHeader } from "../components/page-header.tsx";
import { MetricRow } from "../components/health/metric-row.tsx";
import { Button } from "../components/ui/button.tsx";
import { Card } from "../components/ui/card.tsx";
import { LoadingNote } from "../components/onboarding/loading-note.tsx";
import { reviewCopy } from "../lib/review-copy.ts";
import { useDiagnostics, useHealth } from "../lib/review-queries.ts";

/**
 * The one Health line that says why AI work paused (`§11.3`, issue #65).
 * @param status The engine's reported AI state.
 * @returns The plain sentence the screen shows.
 */
function aiStatusLabel(status: HealthResponse["aiStatus"]): string {
  switch (status) {
    case "paused_budget": {
      return reviewCopy.health.aiPausedBudget;
    }

    case "paused_testing_cap": {
      return reviewCopy.health.aiPausedTestingCap;
    }

    default: {
      return reviewCopy.health.aiOk;
    }
  }
}

/**
 * The Health screen (`docs/SPEC.md` §17). It shows what the engine reports today and makes the redacted diagnostics
 * bundle (§16). The richer §17 metrics need the shared `HealthDetail` contract, so they are named, not invented.
 * @returns The Health screen.
 */
export function HealthRoute() {
  const health = useHealth();
  const diagnostics = useDiagnostics();
  const [bundleNote, setBundleNote] = useState<string | null>(null);

  if (health.isPending) {
    return <LoadingNote label={reviewCopy.common.loading} />;
  }

  if (health.isError) {
    return (
      <p className="text-sm text-need" role="alert">
        {reviewCopy.health.loadFailed}
      </p>
    );
  }

  const report = health.data;

  return (
    <div className="space-y-6">
      <PageHeader titleNode={reviewCopy.health.heading} />

      <Card ariaLabelledBy="health-engine" className="space-y-3 p-4">
        <h2 className="text-sm font-medium" id="health-engine">
          {reviewCopy.health.engine}
        </h2>
        <dl className="grid gap-2 text-sm sm:grid-cols-2">
          <MetricRow
            label={reviewCopy.health.engine}
            value={report.ok ? reviewCopy.health.ok : reviewCopy.health.notOk}
          />
          <MetricRow
            label={reviewCopy.health.database}
            value={report.database}
          />
          <MetricRow label={reviewCopy.health.browser} value={report.browser} />
          <MetricRow
            label={reviewCopy.health.ai}
            value={aiStatusLabel(report.aiStatus)}
          />
          <MetricRow
            label={reviewCopy.health.lastPoll}
            value={report.lastFreehirePollAt ?? reviewCopy.health.neverPolled}
          />
          <MetricRow label={reviewCopy.health.version} value={report.version} />
          <MetricRow
            label={reviewCopy.health.uptime}
            value={String(Math.round(report.uptimeSeconds))}
          />
        </dl>
        <p className="text-xs text-muted-foreground">
          {reviewCopy.health.moreMetrics}
        </p>
      </Card>

      <Card ariaLabelledBy="health-diagnostics" className="space-y-3 p-4">
        <h2 className="text-sm font-medium" id="health-diagnostics">
          {reviewCopy.health.diagnostics}
        </h2>
        <Button
          ariaBusy={diagnostics.isPending}
          disabled={diagnostics.isPending}
          onClick={() => {
            setBundleNote(null);
            diagnostics.mutate(undefined, {
              onSuccess: (result) =>
                setBundleNote(
                  reviewCopy.health.diagnosticsDone(result.bundleId),
                ),
              onError: () => setBundleNote(reviewCopy.health.diagnosticsFailed),
            });
          }}
          testId="make-diagnostics"
          variant="outline"
        >
          {reviewCopy.health.diagnostics}
        </Button>
        {bundleNote === null ? null : (
          <output aria-live="polite" className="block text-sm">
            {bundleNote}
          </output>
        )}
      </Card>
    </div>
  );
}
