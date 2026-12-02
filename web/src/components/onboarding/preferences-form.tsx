import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { SearchProfilesSchema } from "@overture/shared";
import type { SearchProfile } from "@overture/shared";

import { copy } from "../../lib/copy.ts";
import { engineClient } from "../../lib/engine.ts";
import { useMatchCount } from "../../lib/onboarding-api.ts";
import { EMPTY_PREFERENCES } from "../../lib/preferences-values.ts";
import type { PreferencesValues } from "../../lib/preferences-values.ts";
import { buildSearchProfile } from "../../lib/search-profile-draft.ts";
import { Button } from "../ui/button.tsx";
import { PreferencesEmployersSection } from "./preferences-employers-section.tsx";
import { PreferencesLiveCount } from "./preferences-live-count.tsx";
import { PreferencesPlacesSection } from "./preferences-places-section.tsx";
import { PreferencesRolesSection } from "./preferences-roles-section.tsx";

/**
 * The FreeHire query, as the user edits it, with the live count of matching open jobs. The same form serves
 * onboarding Step 4 and Settings → Preferences (`docs/SPEC.md` §7.0).
 * @param props The starting values, the submit label and what happens after a save.
 * @param props.initial The starting values.
 * @param props.profileId The id the profile is stored under.
 * @param props.submitLabel The submit button's label.
 * @param props.collapsible Whether the role list starts behind a summary and Edit.
 * @param props.onSaved Called with the saved profile.
 * @returns The form.
 */
export function PreferencesForm({
  collapsible = false,
  initial = EMPTY_PREFERENCES,
  profileId = "default",
  submitLabel,
  onSaved,
}: {
  collapsible?: boolean;
  initial?: PreferencesValues | undefined;
  profileId?: string;
  submitLabel: string;
  onSaved?: ((profile: SearchProfile) => void) | undefined;
}) {
  const [values, setValues] = useState<PreferencesValues>(initial);
  const queryClient = useQueryClient();
  const { timeZone } = new Intl.DateTimeFormat().resolvedOptions();

  const build = buildSearchProfile(
    {
      titles: values.roles,
      places: values.places.map((place) => place.id),
      workModes: values.workModes,
      excludedEmployers: values.excludedEmployers,
      currentEmployer: values.currentEmployer.trim() || null,
    },
    profileId,
  );

  const profile = build.ok ? build.profile : null;
  const missing = build.ok ? null : copy.preferences.pickRole;

  const count = useMatchCount(profile);

  const save = useMutation({
    mutationFn: async (next: SearchProfile) =>
      engineClient().request(
        "PUT",
        "/api/v1/search-profiles",
        SearchProfilesSchema,
        {
          body: { profiles: [next] },
        },
      ),
    onSuccess: async (_saved, next) => {
      await queryClient.invalidateQueries({ queryKey: ["search-profiles"] });
      onSaved?.(next);
    },
  });

  return (
    <form
      className="space-y-8"
      onSubmit={(event) => {
        event.preventDefault();

        if (profile !== null) {
          save.mutate(profile);
        }
      }}
    >
      <PreferencesRolesSection
        collapsible={collapsible}
        onChange={(roles) => {
          setValues({ ...values, roles });
        }}
        roles={values.roles}
      />
      <PreferencesPlacesSection
        onPlacesChange={(places) => {
          setValues({ ...values, places });
        }}
        onWorkModesChange={(workModes) => {
          setValues({ ...values, workModes });
        }}
        places={values.places}
        workModes={values.workModes}
      />
      <PreferencesEmployersSection
        currentEmployer={values.currentEmployer}
        excludedEmployers={values.excludedEmployers}
        onCurrentEmployerChange={(currentEmployer) => {
          setValues({ ...values, currentEmployer });
        }}
        onExcludedChange={(excludedEmployers) => {
          setValues({ ...values, excludedEmployers });
        }}
      />
      <PreferencesLiveCount
        count={count.data?.count}
        isError={count.isError}
        isPending={count.isPending}
        missing={missing}
        profile={profile}
        timeZone={timeZone}
      />
      {save.isError ? (
        <p className="text-sm text-need" role="alert">
          {copy.preferences.saveFailed}
        </p>
      ) : null}
      <div className="flex justify-end">
        <Button
          disabled={profile === null || save.isPending}
          submit
          size="lg"
          testId="preferences-submit"
        >
          {save.isPending ? copy.preferences.saving : submitLabel}
        </Button>
      </div>
    </form>
  );
}
