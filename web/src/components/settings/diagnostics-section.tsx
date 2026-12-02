import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { z } from "zod";

import { DiagnosticsRequestSchema } from "@overture/shared";
import type { DiagnosticsRequest } from "@overture/shared";

import { copy } from "../../lib/copy.ts";
import { engineClient } from "../../lib/engine.ts";
import { Button } from "../ui/button.tsx";
import { Card } from "../ui/card.tsx";
import { Switch } from "../ui/switch.tsx";

/** PENDING CONTRACT (see onboarding-api.ts): the engine answers with where it saved the bundle. */
const BundleSchema = z.object({ path: z.string().min(1) });

/**
 * Exports the redacted diagnostics bundle (`docs/SPEC.md` §16). The user picks what goes in it.
 * @returns The diagnostics card.
 */
export function DiagnosticsSection() {
  const [request, setRequest] = useState<DiagnosticsRequest>({
    includeScreenshots: false,
    includeTrace: false,
  });

  const exportBundle = useMutation({
    mutationFn: async () =>
      engineClient().request("POST", "/api/v1/diagnostics", BundleSchema, {
        body: DiagnosticsRequestSchema.parse(request),
      }),
  });

  return (
    <Card ariaLabelledBy="diagnostics-title" className="space-y-4 p-6">
      <h2
        className="font-sans text-panel-title font-semibold"
        id="diagnostics-title"
      >
        {copy.settings.diagnosticsHeading}
      </h2>
      <p className="text-sm text-muted-foreground">
        {copy.settings.diagnosticsBody}
      </p>
      <div className="flex items-center justify-between gap-4">
        <span className="text-sm">{copy.settings.screenshots}</span>
        <Switch
          ariaLabel={copy.settings.screenshotsToggle}
          checked={request.includeScreenshots}
          onCheckedChange={(includeScreenshots) =>
            setRequest({ ...request, includeScreenshots })
          }
        />
      </div>
      <div className="flex items-center justify-between gap-4">
        <span className="text-sm">{copy.settings.trace}</span>
        <Switch
          ariaLabel={copy.settings.traceToggle}
          checked={request.includeTrace}
          onCheckedChange={(includeTrace) =>
            setRequest({ ...request, includeTrace })
          }
        />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          disabled={exportBundle.isPending}
          onClick={() => exportBundle.mutate()}
          testId="diagnostics-export"
        >
          {exportBundle.isPending
            ? copy.settings.exporting
            : copy.settings.exportBundle}
        </Button>
        {exportBundle.isSuccess ? (
          <output className="text-sm text-muted-foreground">
            {copy.recovery.saved(exportBundle.data.path)}
          </output>
        ) : null}
        {exportBundle.isError ? (
          <p className="text-sm text-need" role="alert">
            {copy.settings.exportFailed}
          </p>
        ) : null}
      </div>
    </Card>
  );
}
