import { useQuery } from "@tanstack/react-query";

import { SearchProfilesSchema } from "@overture/shared";

import { copy } from "../../lib/copy.ts";
import { engineClient } from "../../lib/engine.ts";
import { LoadingNote } from "../onboarding/loading-note.tsx";
import { PreferencesForm } from "../onboarding/preferences-form.tsx";
import type { PreferencesValues } from "../../lib/preferences-values.ts";
import { Card } from "../ui/card.tsx";

/**
 * Settings → Preferences: the same pickers as onboarding Step 4, starting from the saved search profile.
 * PENDING: the engine stores place ids only, so a saved place shows its id until places carry names.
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

  const initial: PreferencesValues | undefined =
    saved === undefined
      ? undefined
      : {
          roles: [...saved.titles],
          places: saved.places.map((id) => ({
            id,
            name: id,
            kind: "city" as const,
          })),
          workModes: [...saved.workModes],
          // The saved profile does not split out the current employer; every skipped employer stays skipped.
          excludedEmployers: [...saved.excludedEmployers],
          currentEmployer: "",
        };

  return (
    <Card ariaLabelledBy="prefs-title" className="space-y-6 p-6">
      <h2 className="font-sans text-lg font-semibold" id="prefs-title">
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
