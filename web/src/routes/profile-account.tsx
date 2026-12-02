import { Suspense } from "react";
import { Outlet, useLocation, useNavigate } from "react-router";

import { PageHeader } from "../components/page-header.tsx";
import { LoadingNote } from "../components/onboarding/loading-note.tsx";
import {
  ACCOUNT_DEFAULT_TAB,
  ACCOUNT_TABS,
  accountTabPath,
} from "../components/settings/account-tabs.ts";
import { SegmentedControl } from "../components/ui/segmented-control.tsx";
import { SegmentedControlItem } from "../components/ui/segmented-control-item.tsx";
import { copy } from "../lib/copy.ts";

/**
 * `/profile/account`: Overture's Account Settings. The three groups are a segmented control; each group is its own
 * route, so a link opens the group it names.
 * @returns The account settings shell and the active group.
 */
export function ProfileAccountRoute() {
  const location = useLocation();
  const navigate = useNavigate();

  const active =
    ACCOUNT_TABS.find((tab) =>
      location.pathname.startsWith(accountTabPath(tab.slug)),
    )?.slug ?? ACCOUNT_DEFAULT_TAB;

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-6">
      <PageHeader titleNode={copy.settings.accountPageHeading} />
      <SegmentedControl
        ariaLabel={copy.settings.accountTabsLabel}
        onValueChange={(slug) => {
          void navigate(accountTabPath(slug));
        }}
        value={active}
      >
        {ACCOUNT_TABS.map((tab) => (
          <SegmentedControlItem key={tab.slug} value={tab.slug}>
            {tab.label}
          </SegmentedControlItem>
        ))}
      </SegmentedControl>
      <div className="min-w-0 max-w-4xl">
        <Suspense fallback={<LoadingNote label={copy.loading.settings} />}>
          <Outlet />
        </Suspense>
      </div>
    </div>
  );
}
