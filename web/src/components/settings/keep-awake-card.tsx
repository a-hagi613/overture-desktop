import { copy } from "../../lib/copy.ts";
import { formFromSettings } from "../../lib/settings-form.ts";
import { useSettingsPatch } from "../../lib/settings-save.ts";
import { useSettingsQuery } from "../../lib/settings-query.ts";
import { LoadingNote } from "../onboarding/loading-note.tsx";
import { Card } from "../ui/card.tsx";
import { Switch } from "../ui/switch.tsx";

/**
 * Overture-style card for keep-awake. The switch saves straight away.
 * @returns The keep-awake card.
 */
export function KeepAwakeCard() {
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

  const form = formFromSettings(settings.data);

  return (
    <Card
      ariaLabelledBy="keep-awake-title"
      className="flex items-start justify-between gap-4 p-5 md:p-6"
    >
      <div className="min-w-0">
        <h2
          className="font-sans text-panel-title font-semibold"
          id="keep-awake-title"
        >
          {copy.settings.keepAwakeHeading}
        </h2>
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
          {copy.settings.keepAwakeIntro}
        </p>
      </div>
      <Switch
        ariaLabel={copy.settings.keepAwake}
        checked={form.keepAwake}
        disabled={save.isPending}
        onCheckedChange={(keepAwake) => {
          save.mutate({ keepAwake });
        }}
      />
    </Card>
  );
}
