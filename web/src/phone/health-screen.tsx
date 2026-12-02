import { HealthResponseSchema } from "@overture/shared/api";

import { phoneCopy } from "./copy.ts";
import { usePhoneRead } from "./phone-data.ts";
import { formatWhen } from "./format.ts";
import { ReadState } from "./read-state.tsx";

/**
 * The read-only Health screen: whether the desktop's engine, database and browser are fine (`docs/SPEC.md` §13).
 * @returns The screen.
 */
export function HealthScreen() {
  const query = usePhoneRead("/api/v1/health", HealthResponseSchema);

  const handleRetry = query.retry;

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-page-title font-semibold">
        {phoneCopy.health.title}
      </h1>
      <ReadState
        isPending={query.isPending}
        view={query.data}
        onRetry={handleRetry}
      >
        {(health) => (
          <dl className="flex flex-col gap-3 rounded-xl border border-border bg-card p-5 shadow-sh">
            <div className="flex justify-between gap-4">
              <dt className="text-sm text-muted-foreground">
                {phoneCopy.health.version}
              </dt>
              <dd className="text-sm font-medium tabular-nums">
                {health.version}
              </dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-sm text-muted-foreground">
                {phoneCopy.health.database}
              </dt>
              <dd className="text-sm font-medium">{health.database}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-sm text-muted-foreground">
                {phoneCopy.health.browser}
              </dt>
              <dd className="text-sm font-medium">{health.browser}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-sm text-muted-foreground">
                {phoneCopy.health.lastPoll}
              </dt>
              <dd className="text-sm font-medium">
                {health.lastFreehirePollAt === null
                  ? phoneCopy.health.never
                  : formatWhen(health.lastFreehirePollAt)}
              </dd>
            </div>
          </dl>
        )}
      </ReadState>
    </div>
  );
}
