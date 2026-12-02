import { NavLink, Outlet, useLocation } from "react-router";

import { copy } from "../../lib/copy.ts";
import { UpdateBanner } from "../updates/update-banner.tsx";
import { cn } from "../ui/cn.ts";
import { BrandMark } from "./brand-mark.tsx";
import { NAV_ITEMS } from "./nav-items.ts";
import { ThemeToggle } from "./theme-toggle.tsx";

/**
 * The desktop frame: a sidebar on wide windows, a top bar on narrow ones. Every screen renders in its outlet.
 * The header stretches to the page, so the sidebar's paper runs the whole height on long screens; its contents
 * stay in a sticky viewport-high column so the destinations remain reachable.
 * @returns The app frame with the routed screen.
 */
export function AppFrame() {
  const { pathname } = useLocation();
  // The board has six lanes (§9); it needs the window's width, while the reading screens stay a column.
  const wide = pathname.startsWith("/board");

  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground md:flex-row">
      <a
        className="sr-only focus:not-sr-only focus:absolute focus:top-4 focus:left-4 focus:z-50 focus:rounded-md focus:bg-foreground focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-primary-ink"
        href="#main-content"
      >
        {copy.nav.skipToContent}
      </a>
      <header className="border-b border-border bg-sidebar md:flex md:w-56 md:shrink-0 md:border-r md:border-b-0">
        <div className="md:sticky md:top-0 md:flex md:h-dvh md:flex-col">
          <div className="flex items-center gap-3 px-5 py-4">
            <BrandMark size={30} />
            <span className="font-serif text-card-title">
              {copy.nav.brandName}
            </span>
          </div>
          <nav
            aria-label={copy.nav.main}
            className="flex flex-wrap gap-1 px-3 pb-3 md:flex-col md:pb-0"
          >
            {NAV_ITEMS.map((item) => (
              <NavLink
                className={({ isActive }) =>
                  cn(
                    "whitespace-nowrap rounded-md px-3 py-2 text-sm font-medium text-muted-foreground transition duration-150 hover:bg-muted hover:text-foreground max-md:min-h-11 max-md:inline-flex max-md:items-center",
                    isActive && "bg-muted text-foreground",
                  )
                }
                key={item.to}
                to={item.to}
              >
                {item.label}
              </NavLink>
            ))}
          </nav>
          <div className="mt-auto hidden px-3 py-4 md:block">
            <ThemeToggle />
          </div>
        </div>
      </header>
      <main
        className="min-w-0 flex-1 bg-background px-5 py-8 focus:outline-none sm:px-8 lg:px-12"
        id="main-content"
        tabIndex={-1}
      >
        <div
          className={cn("mx-auto", wide ? "max-w-[1440px]" : "max-w-[880px]")}
        >
          <UpdateBanner />
          <Outlet />
        </div>
      </main>
    </div>
  );
}
