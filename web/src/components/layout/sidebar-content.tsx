import { PanelLeftClose } from "lucide-react";
import { lazy, Suspense } from "react";
import { Link } from "react-router";

import { copy } from "../../lib/copy.ts";
import type { NavCounts } from "../../lib/nav-model.ts";
import { buttonVariants } from "../ui/button-variants.ts";
import { Separator } from "../ui/separator.tsx";
import { TooltipHint } from "../ui/tooltip-hint.tsx";
import { BrandMark } from "./brand-mark.tsx";
import { SideNav } from "./side-nav.tsx";
import { SidebarNavUser } from "./sidebar-nav-user.tsx";
import { SidebarSearchButton } from "./sidebar-search-button.tsx";

/*
 * The balance card sits below the fold of the first paint, so it loads after it (the first-paint budget in
 * `scripts/check-bundle-size.ts`). The placeholder keeps its height, so nothing jumps.
 */
const UsageCard = lazy(async () => {
  const module = await import("./usage.tsx");

  return { default: module.UsageCard };
});

/**
 * The whole expanded sidebar: the mark and wordmark, the collapse control, search, the navigation, the usage card and
 * the account menu. Used in the fixed sidebar and inside the mobile sheet.
 * @param props The counts, the collapse and navigation callbacks.
 * @param props.counts The Ready and Needs you counts.
 * @param props.onCollapse Collapses the sidebar (or closes the sheet).
 * @param props.onNavigate Called after a link is followed.
 * @param props.onOpenSearch Opens the search dialog.
 * @returns The sidebar's contents.
 */
export function SidebarContent({
  counts,
  onCollapse,
  onNavigate,
  onOpenSearch,
}: {
  counts: NavCounts;
  onCollapse: () => void;
  onNavigate?: (() => void) | undefined;
  onOpenSearch: () => void;
}) {
  return (
    <div className="flex h-full flex-col gap-1.5 bg-sidebar px-3.5 py-3">
      <div className="flex items-center justify-between px-1.5">
        <Link
          aria-label={copy.nav.brandName}
          className="flex items-center gap-2.5 transition hover:opacity-80"
          onClick={onNavigate}
          to="/board"
        >
          <BrandMark size={30} />
          <span className="font-serif text-card-title leading-none text-foreground">
            {copy.nav.brandName}
          </span>
        </Link>
        <TooltipHint label={copy.shell.collapseSidebar}>
          <button
            aria-label={copy.shell.collapseSidebar}
            className={buttonVariants({ variant: "ghost", size: "icon" })}
            onClick={onCollapse}
            type="button"
          >
            <PanelLeftClose aria-hidden="true" className="h-4 w-4" />
          </button>
        </TooltipHint>
      </div>
      <Separator />
      <SidebarSearchButton onOpen={onOpenSearch} />
      <Separator className="my-2" />
      <div
        className="flex min-h-0 flex-1 flex-col overflow-y-auto py-0.5"
        data-scroll-region
      >
        <SideNav counts={counts} onNavigate={onNavigate} showLabels />
      </div>
      <div className="mt-auto flex flex-col gap-1.5 border-t border-border pt-2">
        <Suspense
          fallback={
            <span
              aria-hidden="true"
              className="block h-16 rounded-xl bg-card"
            />
          }
        >
          <UsageCard />
        </Suspense>
        <SidebarNavUser onNavigate={onNavigate} />
      </div>
    </div>
  );
}
