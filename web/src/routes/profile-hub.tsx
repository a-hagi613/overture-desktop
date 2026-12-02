import { Link } from "react-router";

import { copy } from "../lib/copy.ts";

const PROFILE_PAGES = [
  { to: "/profile/details", label: copy.settings.sectionDetails },
  { to: "/profile/preferences", label: copy.settings.sectionPreferences },
  { to: "/profile/resume", label: copy.settings.resumeHeading },
  { to: "/profile/answers", label: copy.settings.savedAnswersHeading },
  { to: "/profile/billing", label: copy.settings.accountHeading },
  { to: "/profile/account", label: copy.settings.accountPageHeading },
] as const;

/**
 * `/profile`: the Profile hub, a list of its sub-pages. Each link opens its own route.
 * @returns The Profile hub.
 */
export function ProfileHubRoute() {
  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-workspace-title">{copy.settings.profileHeading}</h1>
      </header>
      <nav aria-label={copy.settings.profileHubLabel}>
        <ul className="grid gap-2 sm:grid-cols-2">
          {PROFILE_PAGES.map((page) => (
            <li key={page.to}>
              <Link
                className="flex min-h-11 items-center rounded-md border border-border px-4 text-sm font-medium transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground"
                to={page.to}
              >
                {page.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}
