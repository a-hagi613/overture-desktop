import { NavLink, useLocation } from "react-router";

import { copy } from "../../lib/copy.ts";
import { navBadgeClass } from "../../lib/nav-counts.ts";
import { isNavActive, NAV_TABS } from "../../lib/nav-model.ts";
import type { NavCounts } from "../../lib/nav-model.ts";
import { NAV_ICONS } from "./side-nav.tsx";

/**
 * @param key The tab's destination.
 * @param counts The Ready and Needs you counts.
 * @returns The badge number for the tab; tabs without a queue show none.
 */
function countFor(key: string, counts: NavCounts): number {
  if (key === "review") {
    return counts.ready;
  }

  if (key === "needs-you") {
    return counts.needsYou;
  }

  return 0;
}

/**
 * The narrow-window tab bar along the foot of the screen, as Overture draws it: one tab per primary destination, with
 * its count badge. Hidden from `md` up, where the sidebar takes over.
 * @param props The counts.
 * @param props.counts The Ready and Needs you counts.
 * @returns The tab bar.
 */
export function TabBar({ counts }: { counts: NavCounts }) {
  const { pathname, hash } = useLocation();

  return (
    <nav
      aria-label={copy.nav.tabBarLabel}
      className="sticky bottom-0 z-50 flex h-16 w-full flex-none items-stretch border-t border-border bg-sidebar md:hidden"
    >
      {NAV_TABS.map((tab) => {
        const Icon = NAV_ICONS.get(tab.key);
        const count = countFor(tab.key, counts);
        const active = isNavActive(tab.to, pathname, hash);

        return (
          <NavLink
            aria-current={active ? "page" : undefined}
            className="relative flex min-h-16 min-w-0 flex-1 flex-col items-center justify-center gap-1 text-xs font-semibold text-foreground transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-foreground"
            key={tab.key}
            to={tab.to}
          >
            {active ? (
              <span
                aria-hidden="true"
                className="absolute inset-x-4 top-0 h-0.5 rounded-b-sm bg-signal"
              />
            ) : null}
            {Icon === undefined ? null : <Icon aria-hidden="true" size={20} />}
            <span aria-hidden="true">{tab.label}</span>
            {count === 0 ? null : (
              <span
                aria-hidden="true"
                className={`absolute right-4 top-2 flex h-4 min-w-4 items-center justify-center rounded-lg px-1 text-xs font-semibold tabular-nums ${navBadgeClass(tab.key === "review" ? "ready" : "needs-you")}`}
              >
                {count}
              </span>
            )}
          </NavLink>
        );
      })}
    </nav>
  );
}
