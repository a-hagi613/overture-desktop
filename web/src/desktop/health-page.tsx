/**
 * The desktop Health route's data (issue #182): the engine's `GET /api/v1/health`, refreshed every 15 seconds, and
 * the redacted diagnostics bundle (`POST /api/v1/diagnostics`, `docs/SPEC.md` §16). The engine's own routes and
 * contracts do the work; this page only renders their answers (`health-surface.tsx`).
 */

import { useMutation, useQuery } from "@tanstack/react-query";

import { createDiagnostics, getHealth } from "../lib/p7-api.ts";
import { healthCopy } from "./copy.ts";
import { HealthErrorSurface } from "./health-error-surface.tsx";
import { HealthLoadingSurface } from "./health-loading-surface.tsx";
import type { HealthDiagnosticsNote } from "./health-report.ts";
import { HealthSurface } from "./health-surface.tsx";

const HEALTH_REFETCH_MS = 15_000;

/**
 * The dedicated desktop Health screen (route `/health`).
 * @returns The Health screen in its loading, failed or ready state.
 */
export function HealthPage() {
  const health = useQuery({
    queryFn: async () => getHealth(),
    queryKey: ["health"],
    refetchInterval: HEALTH_REFETCH_MS,
  });

  const diagnostics = useMutation({
    mutationFn: async () =>
      createDiagnostics({ includeScreenshots: false, includeTrace: false }),
  });

  if (health.isPending) {
    return <HealthLoadingSurface />;
  }

  if (health.isError) {
    return (
      <HealthErrorSurface
        onRetry={() => {
          void health.refetch();
        }}
      />
    );
  }

  let note: HealthDiagnosticsNote | null = null;

  if (diagnostics.isSuccess) {
    note = {
      failed: false,
      text: healthCopy.bundleReady(diagnostics.data.bundleId),
    };
  } else if (diagnostics.isError) {
    note = { failed: true, text: healthCopy.bundleFailed };
  }

  return (
    <HealthSurface
      diagnosticsBusy={diagnostics.isPending}
      diagnosticsNote={note}
      onCreateDiagnostics={() => {
        diagnostics.mutate();
      }}
      report={health.data}
    />
  );
}
