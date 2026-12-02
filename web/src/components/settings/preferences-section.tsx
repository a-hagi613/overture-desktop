import { useQuery } from "@tanstack/react-query";

import { SearchProfilesSchema } from "@overture/shared";

import { copy } from "../../lib/copy.ts";
import { engineClient } from "../../lib/engine.ts";
import { preferencesFromProfile } from "../../lib/preferences-values.ts";
import { LoadingNote } from "../onboarding/loading-note.tsx";
import { PreferencesForm } from "../onboarding/preferences-form.tsx";
import { Card } from "../ui/card.tsx";

/**
 * Settings → Preferences: the same pickers as onboarding Step 4, starting from the saved search profile.
 * @returns The preferences card.
 */
export function PreferencesSection() {
  const profiles = useQuery({
    queryKey: ["search-profiles"],
    queryFn: async () =>
      engineClient().request(
        "GET",
        "/api/v1/search-profiles",
        SearchProfilesSchema,
      ),
  });

  if (profiles.isPending) {
    return <LoadingNote label={copy.loading.preferences} />;
  }

  if (profiles.isError) {
    return (
      <p className="text-sm text-need" role="alert">
        {copy.settings.prefsLoadFailed}
      </p>
    );
  }

  const [saved] = profiles.data.profiles;

  const initial =
    saved === undefined ? undefined : preferencesFromProfile(saved);

  return (
    <Card ariaLabelledBy="prefs-title" className="space-y-6 p-6">
      <h2 className="font-sans text-panel-title font-semibold" id="prefs-title">
        {copy.preferences.preferencesHeading}
      </h2>
      <PreferencesForm
        initial={initial}
        key={profiles.dataUpdatedAt}
        submitLabel={copy.preferences.savePreferences}
      />
    </Card>
  );
}
