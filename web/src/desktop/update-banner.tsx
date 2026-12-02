/**
 * The quiet in-app update notice (issue #182, `docs/SPEC.md` §4.1).
 *
 * It reads the update rules in `web/src/lib/app-updates.ts` through the app-wide controller, shows a notice once an
 * update is downloaded, and lets the person Restart or choose Later. It starts the scheduled checks on first
 * render. The markup lives in `update-banner-view.tsx`.
 */

import { useEffect } from "react";

import { appUpdates, useAppUpdates } from "../lib/app-updates-runtime.ts";
import { UpdateBannerView } from "./update-banner-view.tsx";

/**
 * The update banner the desktop shell mounts once; it starts the scheduled checks and reads the real controller.
 * @returns The banner while an update is ready.
 */
export function DesktopUpdateBanner() {
  const updates = useAppUpdates();

  useEffect(() => {
    appUpdates.start();
  }, []);

  return (
    <UpdateBannerView
      onDismiss={() => {
        appUpdates.dismissBanner();
      }}
      onRestart={() => {
        void appUpdates.restart();
      }}
      snapshot={updates}
    />
  );
}
