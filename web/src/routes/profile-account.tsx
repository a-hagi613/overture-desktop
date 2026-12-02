import { Suspense } from "react";
import { Outlet } from "react-router";

import { LoadingNote } from "../components/onboarding/loading-note.tsx";
import { AccountTabsNav } from "../components/settings/account-tabs-nav.tsx";
import { copy } from "../lib/copy.ts";

/**
 * `/profile/account`: Account settings. Its tabs (limits, mail, phone, recovery, diagnostics) are routes of their own;
 * the heading and the tab bar stay on screen while a tab loads.
 * @returns The Account settings shell and the active tab.
 */
export function ProfileAccountRoute() {
  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-workspace-title">
          {copy.settings.accountPageHeading}
        </h1>
      </header>
      <AccountTabsNav />
      <Suspense fallback={<LoadingNote label={copy.loading.settings} />}>
        <Outlet />
      </Suspense>
    </div>
  );
}
