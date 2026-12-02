/**
 * The update banner's markup (issue #182, `docs/SPEC.md` §4.1), drawn from the copied Overture `StatusStrip` and
 * `Button`. It renders purely from an `UpdateSnapshot`, so every state is testable without the controller.
 */

import type { ReactNode } from "react";

import { Button } from "../components/ui/button.tsx";
import { StatusStrip } from "../components/ui/status-strip.tsx";
import type { UpdateSnapshot } from "../lib/app-updates.ts";
import { updateCopy } from "./copy.ts";

function noticeOf(notice: UpdateSnapshot["notice"]): ReactNode | undefined {
  if (notice === "restart-blocked") {
    return updateCopy.restartBlocked;
  }

  if (notice === "install-failed") {
    return <span role="alert">{updateCopy.installFailed}</span>;
  }

  return undefined;
}

/**
 * The banner as it renders from a snapshot; tests pass a fake snapshot.
 * @param props The update snapshot and the two actions.
 * @param props.onDismiss Hides the banner for this session.
 * @param props.onRestart Installs the update and relaunches.
 * @param props.snapshot The update state to draw.
 * @returns The banner, or nothing while no update is ready or the person chose Later.
 */
export function UpdateBannerView({
  onDismiss,
  onRestart,
  snapshot,
}: {
  onDismiss: () => void;
  onRestart: () => void;
  snapshot: UpdateSnapshot;
}) {
  if (snapshot.readyVersion === null || snapshot.bannerDismissed) {
    return null;
  }

  const installing = snapshot.phase === "installing";

  return (
    <StatusStrip
      action={
        <div className="flex flex-wrap items-center gap-2">
          <Button
            ariaBusy={installing}
            disabled={installing}
            onClick={onRestart}
            size="sm"
          >
            {updateCopy.restartNow}
          </Button>
          <Button onClick={onDismiss} size="sm" variant="ghost">
            {updateCopy.later}
          </Button>
        </div>
      }
      ariaLabelledBy="update-banner-title"
      className="mb-6"
      dataTestId="update-banner"
      description={noticeOf(snapshot.notice)}
      title={updateCopy.ready(snapshot.readyVersion)}
      titleId="update-banner-title"
    />
  );
}
