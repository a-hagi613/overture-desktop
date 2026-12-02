import { useMutation, useQueryClient } from "@tanstack/react-query";

import { SettingsSchema } from "@overture/shared";
import type { Settings } from "@overture/shared";

import { engineClient } from "./engine.ts";
import { formFromSettings, settingsFromForm } from "./settings-form.ts";
import type { SettingsForm } from "./settings-form.ts";

/**
 * Saves one change to Settings straight away, as Overture does: the patch is merged into the settings the engine
 * already holds, so each card saves only what it changed.
 * @returns A mutation that takes a patch of form values and saves the merged settings.
 */
export function useSettingsPatch() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (patch: Partial<SettingsForm>) => {
      const current = queryClient.getQueryData<Settings>(["settings"]);

      if (current === undefined) {
        throw new Error("settings are not loaded");
      }

      const next = settingsFromForm({
        ...formFromSettings(current),
        ...patch,
      });

      return engineClient().request("PUT", "/api/v1/settings", SettingsSchema, {
        body: next,
      });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["settings"] });
    },
  });
}
