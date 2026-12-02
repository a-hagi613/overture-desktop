import { NavLink, Outlet } from "react-router";

import { cn } from "../components/ui/cn.ts";
import { phoneCopy } from "./copy.ts";

const TABS = [
  { to: "/", label: phoneCopy.nav.today, end: true },
  { to: "/ready", label: phoneCopy.nav.ready, end: false },
  { to: "/needs-you", label: phoneCopy.nav.needsYou, end: false },
  { to: "/submitted", label: phoneCopy.nav.submitted, end: false },
  { to: "/health", label: phoneCopy.nav.health, end: false },
];

/**
 * The phone's frame: the brand on top, the screen in the middle and five read-only sections along the bottom.
 * @returns The frame with the routed screen.
 */
export function PhoneFrame() {
  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      <a
        className="sr-only focus:not-sr-only focus:absolute focus:top-4 focus:left-4 focus:z-50 focus:rounded-md focus:bg-foreground focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-primary-ink"
        href="#phone-main"
      >
        {phoneCopy.nav.skipToContent}
      </a>
      <header className="border-b border-border px-4 py-3">
        <span className="font-serif text-card-title leading-none">
          {phoneCopy.nav.brand}
        </span>
      </header>
      <main
        className="mx-auto w-full max-w-md flex-1 px-4 py-6"
        id="phone-main"
        tabIndex={-1}
      >
        <Outlet />
      </main>
      <nav
        aria-label={phoneCopy.nav.main}
        className="sticky bottom-0 border-t border-border bg-sidebar"
      >
        <ul className="mx-auto grid max-w-md grid-cols-5">
          {TABS.map((tab) => (
            <li key={tab.to}>
              <NavLink
                end={tab.end}
                to={tab.to}
                className={({ isActive }) =>
                  cn(
                    "flex min-h-11 items-center justify-center px-1 py-3 text-center text-xs font-medium text-muted-foreground",
                    isActive &&
                      "font-semibold text-foreground underline underline-offset-4",
                  )
                }
              >
                {tab.label}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}
