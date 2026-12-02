import { Menu, Search } from "lucide-react";
import { useLocation } from "react-router";

import { copy } from "../../lib/copy.ts";
import { navTitleForPath } from "../../lib/nav-model.ts";
import { buttonVariants } from "../ui/button-variants.ts";

/**
 * The narrow-window top bar: the current page's name, the search control and the control that opens the navigation
 * sheet.
 * @param props The open callbacks.
 * @param props.onOpenNavigation Opens the sheet.
 * @param props.onOpenSearch Opens the search dialog.
 * @returns The header, hidden from `md` up.
 */
export function MobileTopHeader({
  onOpenNavigation,
  onOpenSearch,
}: {
  onOpenNavigation: () => void;
  onOpenSearch: () => void;
}) {
  const { pathname, hash } = useLocation();

  return (
    <header
      className="sticky top-0 z-30 flex h-14 w-full flex-none items-center justify-between gap-2 border-b border-border bg-sidebar px-2 md:hidden"
      data-mobile-header
    >
      <p className="min-w-0 truncate px-2 text-base font-semibold text-foreground">
        {navTitleForPath(pathname, hash)}
      </p>
      <div className="flex shrink-0 items-center gap-0.5">
        <button
          aria-label={copy.shell.searchLabel}
          className={buttonVariants({ variant: "ghost", size: "icon" })}
          onClick={onOpenSearch}
          type="button"
        >
          <Search aria-hidden="true" size={20} />
        </button>
        <button
          aria-label={copy.nav.openNavigation}
          className={buttonVariants({ variant: "ghost", size: "icon" })}
          onClick={onOpenNavigation}
          type="button"
        >
          <Menu aria-hidden="true" size={20} />
        </button>
      </div>
    </header>
  );
}
