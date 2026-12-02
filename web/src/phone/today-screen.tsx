import { TodaySummarySchema } from "@overture/shared/api";

import { Card } from "../components/ui/card.tsx";
import { phoneCopy } from "./copy.ts";
import { CountsGrid } from "./counts-grid.tsx";
import { NotificationsCard } from "./notifications-card.tsx";
import { usePhoneRead } from "./phone-data.ts";
import { ReadState } from "./read-state.tsx";

/**
 * The Today screen: the numbers, read-only, plus the notification opt-in (`docs/SPEC.md` §13).
 * @returns The screen.
 */
export function TodayScreen() {
  const query = usePhoneRead("/api/v1/today", TodaySummarySchema);

  const handleRetry = query.retry;

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-page-title font-semibold">{phoneCopy.today.title}</h1>
      <ReadState
        isPending={query.isPending}
        view={query.data}
        onRetry={handleRetry}
      >
        {(summary) => (
          <Card ariaLabelledBy="today-counts" className="p-5">
            <h2
              id="today-counts"
              className="text-eyebrow uppercase tracking-wide"
            >
              {phoneCopy.today.countsHeading}
            </h2>
            <CountsGrid summary={summary} />
          </Card>
        )}
      </ReadState>
      <NotificationsCard />
    </div>
  );
}
