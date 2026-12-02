import { useQuery } from "@tanstack/react-query";

import { SettingsSchema } from "@overture/shared";

import { engineClient } from "./engine.ts";

/**
 * The engine's Settings, loaded once and shared by every Settings card.
 * @returns The settings query.
 */
export function useSettingsQuery() {
  return useQuery({
    queryKey: ["settings"],
    queryFn: async () =>
      engineClient().request("GET", "/api/v1/settings", SettingsSchema),
  });
}
