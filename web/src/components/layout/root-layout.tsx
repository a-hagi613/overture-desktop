import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { Outlet, useLocation } from "react-router";

import { copy } from "../../lib/copy.ts";
import { useMediaQuery } from "../../lib/media-query.ts";
import { useNavCounts } from "../../lib/nav-counts.ts";
import { UpdateBanner } from "../updates/update-banner.tsx";
import { readRailCollapsed, writeRailCollapsed } from "../../lib/rail-state.ts";
import { cn } from "../ui/cn.ts";
import { SidebarContent } from "./sidebar-content.tsx";

/*
 * The search dialog, the mobile sheet, and the chrome for one window width only (the rail for the middle widths, the
 * top bar and tab bar for narrow ones) load on demand, so the entry stays inside the budget in
 * `scripts/check-bundle-size.ts`. Each one keeps its own space in the layout, so nothing shifts when it arrives.
 */
const BoardRail = lazy(async () => {
  const module = await import("./board-rail.tsx");

  return { default: module.BoardRail };
});

const MobileTopHeader = lazy(async () => {
  const module = await import("./mobile-top-header.tsx");

  return { default: module.MobileTopHeader };
});

const TabBar = lazy(async () => {
  const module = await import("./tab-bar.tsx");

  return { default: module.TabBar };
});

const WorkspaceSearchDialog = lazy(async () => {
  const module = await import("./workspace-search-dialog.tsx");

  return { default: module.WorkspaceSearchDialog };
});

const SidebarDrawer = lazy(async () => {
  const module = await import("./sidebar-drawer.tsx");

  return { default: module.SidebarDrawer };
});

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
  const [searchMounted, setSearchMounted] = useState(false);
  const [sheetMounted, setSheetMounted] = useState(false);

  const openSearch = useCallback((open: boolean) => {
    if (open) {
      setSearchMounted(true);
    }

    setSearchOpen(open);
  }, []);

  const openSheet = useCallback((open: boolean) => {
    if (open) {
      setSheetMounted(true);
    }

    setSheetOpen(open);
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        openSearch(!searchOpen);
      }
    };

    globalThis.addEventListener("keydown", onKeyDown);

    return () => {
      globalThis.removeEventListener("keydown", onKeyDown);
    };
  }, [openSearch, searchOpen]);

  const toggleRail = useCallback(() => {
    setRailCollapsed((current) => {
      writeRailCollapsed(globalThis.localStorage, !current);

      return !current;
    });
  }, []);

  const wide = desktop && !railCollapsed;
  // The board has six lanes and Ready is a table (`docs/SPEC.md` §9); both take the whole width, the reading screens stay a column.
  const board = pathname.startsWith("/board") || pathname.startsWith("/ready");

  const handleExpand = () => {
    if (desktop) {
      toggleRail();

      return;
    }

    openSheet(true);
  };

  const handleCollapse = () => {
    if (desktop) {
      toggleRail();

      return;
    }

    openSheet(false);
  };

  return (
    <>
      <a
        className="sr-only focus:not-sr-only focus:absolute focus:top-4 focus:left-4 focus:z-50 focus:rounded-md focus:bg-foreground focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-primary-ink"
        href="#main-content"
      >
        {copy.nav.skipToContent}
      </a>
      <div className="relative overflow-x-clip bg-background text-foreground">
        <div className="relative z-10 flex min-h-screen flex-col md:flex-row">
          <Suspense fallback={null}>
            <MobileTopHeader
              onOpenNavigation={() => openSheet(true)}
              onOpenSearch={() => openSearch(true)}
            />
          </Suspense>
          {wide ? (
            <aside
              className="fixed inset-y-0 left-0 z-20 hidden w-64 flex-col border-r border-border bg-sidebar xl:flex 2xl:w-72"
              data-shell-sidebar
            >
              <SidebarContent
                counts={counts}
                onCollapse={handleCollapse}
                onOpenSearch={() => openSearch(true)}
              />
            </aside>
          ) : (
            <Suspense fallback={null}>
              <BoardRail counts={counts} onExpand={handleExpand} />
            </Suspense>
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
              <UpdateBanner />
              <Outlet />
            </div>
          </main>
          <Suspense fallback={null}>
            <TabBar counts={counts} />
          </Suspense>
        </div>
        {sheetMounted ? (
          <Suspense fallback={null}>
            <SidebarDrawer
              counts={counts}
              onOpenChange={openSheet}
              onOpenSearch={() => openSearch(true)}
              open={sheetOpen && !desktop}
            />
          </Suspense>
        ) : null}
        {searchMounted ? (
          <Suspense fallback={null}>
            <WorkspaceSearchDialog
              onOpenChange={openSearch}
              open={searchOpen}
            />
          </Suspense>
        ) : null}
      </div>
    </>
  );
}
