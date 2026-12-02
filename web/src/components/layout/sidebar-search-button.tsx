import { Search } from "lucide-react";

import { copy } from "../../lib/copy.ts";

/**
 * The search field at the top of the sidebar, as Overture draws it. The desktop has no search screen yet, so the
 * control is shown disabled rather than opening nothing.
 * @returns A disabled search button.
 */
export function SidebarSearchButton() {
  return (
    <button
      className="flex h-10 w-full cursor-not-allowed items-center gap-2.5 rounded-md border border-input bg-card px-3 text-left text-sm font-medium text-muted-foreground opacity-60"
      disabled
      type="button"
    >
      <Search
        aria-hidden="true"
        className="h-4 w-4 shrink-0 text-muted-foreground"
      />
      <span className="min-w-0 flex-1 truncate">
        {copy.shell.searchCompact}
      </span>
    </button>
  );
}
