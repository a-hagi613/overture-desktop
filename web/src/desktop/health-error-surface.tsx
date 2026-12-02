/**
 * The Health screen's failed card (issue #182), drawn from the copied Overture `PageHeader`, `Card` and `Button`.
 */

import { PageHeader } from "../components/page-header.tsx";
import { Button } from "../components/ui/button.tsx";
import { Card } from "../components/ui/card.tsx";
import { healthCopy } from "./copy.ts";

/**
 * The Health screen when the engine's health check failed.
 * @param props The retry action.
 * @param props.onRetry Asks the engine again.
 * @returns The load-failed card.
 */
export function HealthErrorSurface({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="flex flex-1 flex-col">
      <PageHeader lead={healthCopy.lead} titleNode={healthCopy.heading} />
      <Card
        ariaLabel={healthCopy.heading}
        className="mt-3 flex flex-wrap items-center justify-between gap-4 px-4 py-5 sm:px-5"
      >
        <p className="text-sm font-semibold text-foreground" role="alert">
          {healthCopy.loadFailed}
        </p>
        <Button onClick={onRetry} size="sm" variant="outline">
          {healthCopy.retry}
        </Button>
      </Card>
    </div>
  );
}
