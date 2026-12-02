import { useEffect } from "react";

import { copy } from "../../lib/copy.ts";
import { appUpdates, useAppUpdates } from "../../lib/app-updates-runtime.ts";
import { Button } from "../ui/button.tsx";

/**
 * The quiet update banner at the top of the content area (`docs/SPEC.md` §4.1). It shows once an update is downloaded.
 * Restart installs and relaunches; Later hides it for this session. It starts the scheduled checks on first render.
 * @returns The banner, or nothing while no update is ready.
 */
export function UpdateBanner() {
  const updates = useAppUpdates();

  useEffect(() => {
    appUpdates.start();
  }, []);

  if (updates.readyVersion === null || updates.bannerDismissed) {
    return null;
  }

  const installing = updates.phase === "installing";

  return (
    <section
      aria-label={copy.updates.bannerLabel}
      className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-card px-4 py-3"
      data-testid="update-banner"
    >
      <div className="min-w-0 space-y-1">
        <output className="block text-sm">
          {copy.updates.ready(updates.readyVersion)}
        </output>
        {updates.notice === "restart-blocked" ? (
          <output className="block text-xs text-muted-foreground">
            {copy.updates.restartBlocked}
          </output>
        ) : null}
        {updates.notice === "install-failed" ? (
          <p className="text-xs text-need" role="alert">
            {copy.updates.installFailed}
          </p>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          ariaBusy={installing}
          disabled={installing}
          onClick={() => {
            void appUpdates.restart();
          }}
          size="sm"
          testId="update-restart"
        >
          {copy.updates.restartNow}
        </Button>
        <Button
          onClick={() => {
            appUpdates.dismissBanner();
          }}
          size="sm"
          testId="update-later"
          variant="ghost"
        >
          {copy.updates.later}
        </Button>
      </div>
    </section>
  );
}
