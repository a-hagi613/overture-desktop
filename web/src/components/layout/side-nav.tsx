import {
  Activity,
  CircleHelp,
  ClipboardList,
  Columns3,
  Files,
  FileText,
  ListChecks,
  Settings,
  SlidersHorizontal,
  UserSearch,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Link, useLocation } from "react-router";

import { copy } from "../../lib/copy.ts";
import {
  isNavActive,
  NAV_APPLICATIONS,
  NAV_BOTTOM,
  NAV_PROFILE,
} from "../../lib/nav-model.ts";
import type { NavCounts, NavDestination } from "../../lib/nav-model.ts";
import { navBadgeClass } from "../../lib/nav-counts.ts";
import { Separator } from "../ui/separator.tsx";
import { SidebarNavGroup } from "./sidebar-nav-group.tsx";
import type { SidebarGroupItem } from "./sidebar-nav-group.tsx";

const ROW_CLASS =
  "relative flex min-h-8 items-center gap-3 rounded-md border px-2.5 text-sm font-medium transition";

const ROW_IDLE = "border-transparent text-foreground hover:bg-muted";
const ROW_ACTIVE = "border-border bg-card text-foreground";

/** Overture's icon for each destination, by key. */
export const NAV_ICONS = new Map<string, LucideIcon>([
  ["board", Columns3],
  ["review", ListChecks],
  ["needs-you", CircleHelp],
  ["resume", FileText],
  ["preferences", SlidersHorizontal],
  ["details", ClipboardList],
  ["health", Activity],
  ["settings", Settings],
]);

/**
 * The sidebar's navigation: the Applications group, the Profile group and the secondary items. On the collapsed rail
 * (`showLabels` false) every row is an icon with its name read aloud, and each group opens as a menu.
 * @param props The counts, whether labels show, and what to run after a navigation.
 * @param props.counts The Ready and Needs you counts.
 * @param props.onNavigate Called after a link is followed (the sheet closes itself).
 * @param props.showLabels Whether the expanded sidebar's labels show.
 * @returns The navigation.
 */
export function SideNav({
  counts,
  onNavigate,
  showLabels,
}: {
  counts: NavCounts;
  onNavigate?: (() => void) | undefined;
  showLabels: boolean;
}) {
  const { pathname, hash } = useLocation();
  const active = (to: string) => isNavActive(to, pathname, hash);

  const toItem = (
    destination: NavDestination,
    badgeCount?: number,
    badgeClass?: string,
  ): SidebarGroupItem => ({
    badgeClass,
    badgeCount,
    icon: NAV_ICONS.get(destination.key) ?? Columns3,
    isActive: active(destination.to),
    key: destination.key,
    label: destination.label,
    srLabel: destination.label,
    to: destination.to,
  });

  const readyCount = counts.ready;
  const needsYouCount = counts.needsYou;

  const applicationsItems: SidebarGroupItem[] = NAV_APPLICATIONS.map(
    (destination) => {
      if (destination.key === "review") {
        return toItem(destination, readyCount, navBadgeClass("ready"));
      }

      if (destination.key === "needs-you") {
        return toItem(destination, needsYouCount, navBadgeClass("needs-you"));
      }

      return toItem(destination);
    },
  );

  const profileItems: SidebarGroupItem[] = NAV_PROFILE.map((destination) =>
    toItem(destination),
  );

  const applicationsBadgeClass =
    needsYouCount > 0 ? navBadgeClass("needs-you") : navBadgeClass("ready");

  return (
    <nav aria-label={copy.nav.main} className="flex w-full flex-col gap-0.5">
      <SidebarNavGroup
        badgeClass={applicationsBadgeClass}
        badgeCount={readyCount + needsYouCount}
        icon={Files}
        items={applicationsItems}
        label={copy.nav.applicationsGroup}
        menuLabel={copy.nav.applicationsMenuLabel}
        onNavigate={onNavigate}
        storageKey="overture.sidebar.applicationsOpen"
        wide={showLabels}
      />

      <Separator className="my-1.5" />

      <SidebarNavGroup
        icon={UserSearch}
        items={profileItems}
        label={copy.nav.jobProfile}
        menuLabel={copy.nav.jobProfileMenuLabel}
        onNavigate={onNavigate}
        storageKey="overture.jobProfileOpen"
        wide={showLabels}
      />

      <Separator className="my-1.5" />

      {NAV_BOTTOM.map((destination) => {
        const Icon = NAV_ICONS.get(destination.key) ?? Columns3;

        const isActive =
          destination.key === "settings"
            ? pathname === "/settings"
            : active(destination.to);

        return (
          <Link
            aria-current={isActive ? "page" : undefined}
            className={`${ROW_CLASS} ${isActive ? ROW_ACTIVE : ROW_IDLE} ${showLabels ? "" : "justify-center"}`}
            key={destination.key}
            onClick={onNavigate}
            to={destination.to}
          >
            {isActive ? (
              <span
                aria-hidden="true"
                className="absolute -left-px bottom-1.5 top-1.5 w-0.5 rounded-full bg-signal"
              />
            ) : null}
            <Icon aria-hidden="true" className="shrink-0" size={18} />
            {showLabels ? (
              <span className="whitespace-nowrap">{destination.label}</span>
            ) : (
              <span className="sr-only">{destination.label}</span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}
