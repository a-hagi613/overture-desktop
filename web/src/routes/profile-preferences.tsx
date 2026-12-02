import { copy } from "../lib/copy.ts";
import { PreferencesSection } from "../components/settings/preferences-section.tsx";

/**
 * `/profile/preferences`: the job search pickers.
 * @returns The preferences page.
 */
export function ProfilePreferencesRoute() {
  return (
    <div className="space-y-6">
      <h1 className="text-workspace-title">
        {copy.settings.sectionPreferences}
      </h1>
      <PreferencesSection collapsible />
    </div>
  );
}
