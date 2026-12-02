import { PanelLeftOpen } from "lucide-react";
import { Link } from "react-router";

import { copy } from "../../lib/copy.ts";
import type { NavCounts } from "../../lib/nav-model.ts";
import { buttonVariants } from "../ui/button-variants.ts";
import { Separator } from "../ui/separator.tsx";
import { TooltipHint } from "../ui/tooltip-hint.tsx";
import { BrandMark } from "./brand-mark.tsx";
import { SideNav } from "./side-nav.tsx";
import { SidebarNavUser } from "./sidebar-nav-user.tsx";

/**
 * The collapsed sidebar: a narrow icon rail with the mark, the navigation as icons (each with a tooltip) and the
 * account avatar. Its expand control brings the full sidebar back.
 * @param props The counts and the expand callback.
 * @param props.counts The Ready and Needs you counts.
 * @param props.onExpand Expands the sidebar (or opens the sheet on a narrow window).
 * @returns The icon rail.
 */
export function BoardRail({
  counts,
  onExpand,
}: {
  counts: NavCounts;
  onExpand: () => void;
}) {
  return (
    <aside
      className="fixed inset-y-0 left-0 z-20 hidden w-18 flex-col items-center gap-1.5 border-r border-border bg-sidebar py-3 md:flex"
      data-shell-rail
    >
      <Link
        aria-label={copy.nav.brandName}
        className="flex h-10 w-10 items-center justify-center"
        to="/board"
      >
        <BrandMark size={30} />
      </Link>
      <TooltipHint label={copy.shell.expandSidebar}>
        <button
          aria-label={copy.shell.expandSidebar}
          className={buttonVariants({ variant: "ghost", size: "icon" })}
          onClick={onExpand}
          type="button"
        >
          <PanelLeftOpen aria-hidden="true" className="h-4 w-4" />
        </button>
      </TooltipHint>
      <Separator className="my-1 w-8" />
      <div className="flex min-h-0 flex-1 flex-col items-center overflow-y-auto">
        <SideNav counts={counts} showLabels={false} />
      </div>
      <SidebarNavUser compact />
    </aside>
  );
}
