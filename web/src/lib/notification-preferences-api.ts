/**
 * The Settings notification switches.
 *
 * Overture's account server stored one preference row per person. The desktop account server has no preference
 * store yet, so this adapter reports the documented default (every kind on) and refuses a save instead of
 * pretending the switch was kept (see `docs/design/overture-adapter-gaps.md`).
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

/** The kinds Settings lists, in Overture's order. */
export const NOTIFICATION_PREFERENCE_KEYS = [
  "ready",
  "review",
  "reply",
  "interview",
  "offer",
  "stage_move",
  "code_wait",
  "paused",
  "failed",
] as const;

export type NotificationPreferenceKey =
  (typeof NOTIFICATION_PREFERENCE_KEYS)[number];

export type NotificationPreferences = Record<
  NotificationPreferenceKey,
  boolean
>;

/** Every kind starts on until a person turns it off; the desktop cannot store the off yet. */
export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
  code_wait: true,
  failed: true,
  interview: true,
  offer: true,
  paused: true,
  ready: true,
  reply: true,
  review: true,
  stage_move: true,
};

export const NOTIFICATION_PREFERENCES_QUERY_KEY = [
  "notification-preferences",
] as const;

/**
 * @returns The default preferences; the desktop server stores none.
 */
export async function fetchNotificationPreferences(): Promise<NotificationPreferences> {
  return await Promise.resolve(DEFAULT_NOTIFICATION_PREFERENCES);
}

/**
 * @param input The switch the person toggled.
 * @returns Never; there is nowhere to save it.
 */
export async function saveNotificationPreference(input: {
  enabled: boolean;
  kind: NotificationPreferenceKey;
}): Promise<NotificationPreferences> {
  return await Promise.reject(
    new Error(
      `Saving the ${input.kind} notification switch is not available on this computer yet; ` +
        "the default stays on.",
    ),
  );
}

/**
 * @returns The query whose data is the (default) preference map.
 */
export function useNotificationPreferences() {
  return useQuery({
    queryKey: NOTIFICATION_PREFERENCES_QUERY_KEY,
    queryFn: fetchNotificationPreferences,
  });
}

/**
 * Saves one switch. The new value shows at once and rolls back when the save fails, so a switch never shows a
 * kind as off while the server still sends it.
 *
 * @returns The mutation; its result is the saved preferences.
 */
export function useSetNotificationPreference() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: saveNotificationPreference,
    onMutate: async ({ enabled, kind }) => {
      await queryClient.cancelQueries({
        queryKey: NOTIFICATION_PREFERENCES_QUERY_KEY,
      });

      const previous = queryClient.getQueryData<NotificationPreferences>(
        NOTIFICATION_PREFERENCES_QUERY_KEY,
      );

      if (previous !== undefined) {
        queryClient.setQueryData<NotificationPreferences>(
          NOTIFICATION_PREFERENCES_QUERY_KEY,
          {
            ...previous,
            [kind]: enabled,
          },
        );
      }

      return { previous };
    },
    onError: (_error, _input, context) => {
      if (context?.previous !== undefined) {
        queryClient.setQueryData(
          NOTIFICATION_PREFERENCES_QUERY_KEY,
          context.previous,
        );
      }
    },
    onSuccess: (saved) => {
      queryClient.setQueryData(NOTIFICATION_PREFERENCES_QUERY_KEY, saved);
    },
  });
}
