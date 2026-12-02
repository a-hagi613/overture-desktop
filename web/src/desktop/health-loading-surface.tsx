/**
 * The Health screen's loading card (issue #182), drawn from the copied Overture `PageHeader`, `Card` and the
 * shared `BusyIndicator`.
 */

import { BusyIndicator } from "../components/busy-indicator.tsx";
import { PageHeader } from "../components/page-header.tsx";
import { Card } from "../components/ui/card.tsx";
import { healthCopy } from "./copy.ts";

/**
 * The Health screen while the engine has not answered yet.
 * @returns The loading card.
 */
export function HealthLoadingSurface() {
  return (
    <div className="flex flex-1 flex-col">
      <PageHeader lead={healthCopy.lead} titleNode={healthCopy.heading} />
      <Card
        ariaBusy
        ariaLabel={healthCopy.heading}
        className="mt-3 px-4 py-5 sm:px-5"
      >
        <output
          aria-live="polite"
          className="flex items-center gap-2 text-sm text-muted-foreground"
        >
          <BusyIndicator />
          {healthCopy.loading}
        </output>
      </Card>
    </div>
  );
}
