import { PageHeader } from "../components/page-header.tsx";
import { PreferencesSection } from "../components/settings/preferences-section.tsx";
import { copy } from "../lib/copy.ts";

/**
 * `/profile/preferences`: Overture's Job Preferences page.
 * @returns The preferences page.
 */
export function ProfilePreferencesRoute() {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-6">
      <PageHeader titleNode={copy.settings.preferencesTitle} />
      <div className="min-w-0 max-w-4xl">
        <PreferencesSection collapsible />
      </div>
    </div>
  );
}
