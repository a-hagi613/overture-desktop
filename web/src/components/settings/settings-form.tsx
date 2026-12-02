import { useQuery } from "@tanstack/react-query";

import { SettingsSchema } from "@overture/shared";
import type { PlanKind, Settings } from "@overture/shared";

import { copy } from "../../lib/copy.ts";
import { engineClient } from "../../lib/engine.ts";
import type { SettingsForm } from "../../lib/settings-form.ts";
import { LoadingNote } from "../onboarding/loading-note.tsx";
import { SettingsEditor } from "./settings-editor.tsx";

/**
 * Converts the engine's settings into the form's shape.
 * @param settings The settings the engine holds.
 * @returns The form values.
 */
function toForm(settings: Settings): SettingsForm {
  return {
    dailyLimitEnabled: settings.dailyLimitEnabled,
    dailyLimit: settings.dailyLimit,
    guessHowDidYouHear: settings.guessWhitelist.howDidYouHear,
    guessPreferredName: settings.guessWhitelist.preferredName,
    guessAge18Plus: settings.guessWhitelist.age18Plus,
    keepAwake: settings.keepAwake,
    scoreDailyLimit: settings.scoreDailyLimit,
    timeZone: settings.timeZone,
  };
}

/**
 * Loads the engine's settings and shows them for editing.
 * @param props The user's plan, which sets the daily-limit cap.
 * @param props.plan The user's plan.
 * @returns The settings card.
 */
export function SettingsFormCard({ plan }: { plan: PlanKind }) {
  const settings = useQuery({
    queryKey: ["settings"],
    queryFn: async () =>
      engineClient().request("GET", "/api/v1/settings", SettingsSchema),
  });

  if (settings.isPending) {
    return <LoadingNote label={copy.loading.settings} />;
  }

  if (settings.isError) {
    return (
      <p className="text-sm text-need" role="alert">
        {copy.settings.loadFailed}
      </p>
    );
  }

  return (
    <SettingsEditor
      initial={toForm(settings.data)}
      key={settings.dataUpdatedAt}
      plan={plan}
    />
  );
}
