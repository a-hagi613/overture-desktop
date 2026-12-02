import type { PlanKind } from "@overture/shared";

import { copy } from "../../lib/copy.ts";
import { formFromSettings } from "../../lib/settings-form.ts";
import { useSettingsPatch } from "../../lib/settings-save.ts";
import { useSettingsQuery } from "../../lib/settings-query.ts";
import { LoadingNote } from "../onboarding/loading-note.tsx";
import { SendingLimitsForm } from "./sending-limits-form.tsx";

/**
 * Overture's Sending limits card: the daily limit, the AI score limit and the three answers we may guess. Each
 * change saves straight away.
 * @param props The signed-in plan, which caps the daily limit.
 * @param props.plan The account's plan.
 * @returns The sending limits card.
 */
export function SendingLimits({ plan }: { plan: PlanKind }) {
  const settings = useSettingsQuery();
  const save = useSettingsPatch();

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
    <SendingLimitsForm
      initial={formFromSettings(settings.data)}
      key={settings.dataUpdatedAt}
      plan={plan}
      saving={save.isPending}
      onSave={(patch) => {
        save.mutate(patch);
      }}
      failed={save.isError}
    />
  );
}
