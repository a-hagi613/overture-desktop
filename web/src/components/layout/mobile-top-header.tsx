import { Search } from "lucide-react";
import { useLocation } from "react-router";

import { copy } from "../../lib/copy.ts";
import { useMe } from "../../lib/desktop-sign-in.ts";
import { navTitleForPath } from "../../lib/nav-model.ts";
import { UserAvatar } from "./user-avatar.tsx";

const ACTION_CLASS =
  "relative inline-flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-md text-foreground transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground focus-visible:ring-offset-2 focus-visible:ring-offset-sidebar";

/**
 * The narrow-window top bar, as Overture draws it: the page's name, the search control, and the avatar. The avatar
 * opens the navigation sheet, which holds the Profile items and the account menu until the Profile hub lands.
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
  const me = useMe();
  const email = me.data?.user.email ?? "";
  const name = me.data?.user.name ?? "";

  return (
    <header
      className="sticky top-0 z-30 flex h-14 w-full flex-none items-center justify-between gap-2 border-b border-border bg-sidebar px-2 md:hidden"
      data-mobile-header
    >
      <p className="min-w-0 truncate px-2 text-base font-semibold text-foreground">
        {navTitleForPath(pathname, hash)}
      </p>
      <nav
        aria-label={copy.nav.mobileActionsLabel}
        className="flex shrink-0 items-center gap-0.5"
      >
        <button
          aria-label={copy.shell.searchLabel}
          className={ACTION_CLASS}
          onClick={onOpenSearch}
          type="button"
        >
          <Search aria-hidden="true" size={20} />
        </button>
        <button
          aria-label={copy.nav.openNavigation}
          className={ACTION_CLASS}
          onClick={onOpenNavigation}
          type="button"
        >
          <UserAvatar email={email} name={name} size="sm" />
        </button>
      </nav>
    </header>
  );
}
