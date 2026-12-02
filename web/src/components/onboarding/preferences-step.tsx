import { SearchProfilesSchema } from "@overture/shared";
import { useQuery } from "@tanstack/react-query";

import { copy } from "../../lib/copy.ts";
import { engineClient } from "../../lib/engine.ts";
import { useFacts } from "../../lib/onboarding-api.ts";
import {
  preferencesFromFacts,
  preferencesFromProfile,
} from "../../lib/preferences-values.ts";
import { LoadingNote } from "./loading-note.tsx";
import { PreferencesForm } from "./preferences-form.tsx";

/**
 * Onboarding Step 4: the same Preferences form Settings uses. It starts from the saved profile when the person
 * comes back to the step (Back or Forward), otherwise from the resume's current employer (`docs/SPEC.md` §7.0).
 * @param props The submit label and what happens after a save.
 * @param props.submitLabel The button's label.
 * @param props.onSaved Called once the profile is saved.
 * @returns The step, or a loading note while the facts load.
 */
export function PreferencesStep({
  onSaved,
  submitLabel,
}: {
  onSaved: () => void;
  submitLabel: string;
}) {
  const facts = useFacts();

  const profiles = useQuery({
    queryFn: async () =>
      engineClient().request(
        "GET",
        "/api/v1/search-profiles",
        SearchProfilesSchema,
      ),
    queryKey: ["search-profiles"],
  });

  if (facts.isPending || profiles.isPending) {
    return <LoadingNote label={copy.loading.preferences} />;
  }

  const [saved] = profiles.data?.profiles ?? [];

  const initial =
    saved === undefined
      ? preferencesFromFacts(facts.data?.facts ?? {})
      : preferencesFromProfile(saved);

  return (
    <PreferencesForm
      initial={initial}
      onSaved={onSaved}
      submitLabel={submitLabel}
    />
  );
}
