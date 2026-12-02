/**
 * The Account settings tab bar (`docs/SPEC.md` §7.0). Each tab is a router link, so Back, Forward and a shared link
 * all land on the same tab, and the active tab carries `aria-current`.
 */

import { NavLink } from "react-router";

import { copy } from "../../lib/copy.ts";
import { ACCOUNT_TABS, accountTabPath } from "./account-tabs.ts";

/**
 * @returns The tab bar that opens each Account settings tab.
 */
export function AccountTabsNav() {
  return (
    <nav
      aria-label={copy.settings.accountTabsLabel}
      className="flex flex-wrap gap-1 border-b border-border pb-2"
    >
      {ACCOUNT_TABS.map((tab) => (
        <NavLink
          className={({ isActive }) =>
            `inline-flex min-h-11 items-center rounded-md px-3 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground ${
              isActive
                ? "bg-muted text-foreground"
                : "text-muted-foreground hover:bg-muted hover:text-foreground"
            }`
          }
          key={tab.slug}
          to={accountTabPath(tab.slug)}
        >
          {tab.label}
        </NavLink>
      ))}
    </nav>
  );
}
