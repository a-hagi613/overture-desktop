import { useCallback, useState } from "react";
import { Outlet, useLocation } from "react-router";
import { Provider as TooltipProvider } from "@radix-ui/react-tooltip";

import { copy } from "../../lib/copy.ts";
import { useMediaQuery } from "../../lib/media-query.ts";
import { useNavCounts } from "../../lib/nav-counts.ts";
import { readRailCollapsed, writeRailCollapsed } from "../../lib/rail-state.ts";
import { cn } from "../ui/cn.ts";
import { BoardRail } from "./board-rail.tsx";
import { MobileTopHeader } from "./mobile-top-header.tsx";
import { SidebarContent } from "./sidebar-content.tsx";
import { SidebarDrawer } from "./sidebar-drawer.tsx";
import { TabBar } from "./tab-bar.tsx";
import { WorkspaceSearchDialog } from "./workspace-search-dialog.tsx";

/**
 * The app shell, ported from Overture's root layout: the sidebar (or its collapsed rail) beside the screen, and on
 * narrow windows a top bar with a sheet. The collapsed state is kept in `localStorage`, as Overture keeps it.
 * @returns The shell with the routed screen.
 */
export function RootLayout() {
  const { pathname } = useLocation();
  const counts = useNavCounts();
  const desktop = useMediaQuery("(min-width: 1280px)");

  const [railCollapsed, setRailCollapsed] = useState(() =>
    readRailCollapsed(globalThis.localStorage),
  );

  const [sheetOpen, setSheetOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);

  const toggleRail = useCallback(() => {
    setRailCollapsed((current) => {
      writeRailCollapsed(globalThis.localStorage, !current);

      return !current;
    });
  }, []);

  const wide = desktop && !railCollapsed;
  // The board has six lanes (`docs/SPEC.md` §9); it takes the whole width, the reading screens stay a column.
  const board = pathname.startsWith("/board");

  const handleExpand = () => {
    if (desktop) {
      toggleRail();

      return;
    }

    setSheetOpen(true);
  };

  const handleCollapse = () => {
    if (desktop) {
      toggleRail();

      return;
    }

    setSheetOpen(false);
  };

  return (
    <TooltipProvider delayDuration={250}>
      <a
        className="sr-only focus:not-sr-only focus:absolute focus:top-4 focus:left-4 focus:z-50 focus:rounded-md focus:bg-foreground focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-primary-ink"
        href="#main-content"
      >
        {copy.nav.skipToContent}
      </a>
      <div className="relative overflow-x-clip bg-background text-foreground">
        <div className="relative z-10 flex min-h-screen flex-col md:flex-row">
          <MobileTopHeader
            onOpenNavigation={() => setSheetOpen(true)}
            onOpenSearch={() => setSearchOpen(true)}
          />
          {wide ? (
            <aside
              className="fixed inset-y-0 left-0 z-20 hidden w-64 flex-col border-r border-border bg-sidebar xl:flex 2xl:w-72"
              data-shell-sidebar
            >
              <SidebarContent
                counts={counts}
                onCollapse={handleCollapse}
                onOpenSearch={() => setSearchOpen(true)}
              />
            </aside>
          ) : (
            <BoardRail counts={counts} onExpand={handleExpand} />
          )}
          <div
            aria-hidden="true"
            className={
              wide
                ? "hidden w-64 flex-none xl:block 2xl:w-72"
                : "hidden w-18 flex-none md:block"
            }
          />
          <main
            className="flex min-w-0 flex-1 flex-col px-4 pb-6 pt-5 outline-none md:px-7 md:pb-6 md:pt-6 2xl:px-14 2xl:pt-7"
            id="main-content"
            tabIndex={-1}
          >
            <div
              className={cn(
                "mx-auto flex w-full max-w-7xl flex-1 flex-col",
                board && "max-w-none",
              )}
            >
              <Outlet />
            </div>
          </main>
          <TabBar counts={counts} />
        </div>
        <SidebarDrawer
          counts={counts}
          onOpenChange={setSheetOpen}
          onOpenSearch={() => setSearchOpen(true)}
          open={sheetOpen && !desktop}
        />
        <WorkspaceSearchDialog onOpenChange={setSearchOpen} open={searchOpen} />
      </div>
    </TooltipProvider>
  );
}
