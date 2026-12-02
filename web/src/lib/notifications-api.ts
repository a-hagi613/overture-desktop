/**
 * Notifications, on the phone-web surface (Overture `src/web/lib/notifications-api.ts`). The desktop app has no
 * notifications server yet, so every loader answers the typed `unavailable` result and no request leaves the app
 * (`web/src/lib/desktop-features.ts`). The shapes are Overture's, so the copied page and nav compile unchanged.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";

import { SurfaceUnavailableError } from "./desktop-features.ts";

const notificationSchema = z.object({
  at: z.number(),
  body: z.string(),
  id: z.string(),
  kind: z.string(),
  pushedAt: z.number().nullable(),
  readAt: z.number().nullable(),
  title: z.string(),
  url: z.string(),
});

const notificationsSchema = z.object({
  notifications: z.array(notificationSchema),
  now: z.number(),
  unread: z.number(),
});

export type NotificationRow = z.infer<typeof notificationSchema>;

export type NotificationsResponse = z.infer<typeof notificationsSchema>;

export const NOTIFICATIONS_QUERY_KEY = ["notifications"] as const;

/**
 * @returns The notifications, or the typed `unavailable` result, thrown before any request.
 */
export async function loadNotifications(): Promise<NotificationsResponse> {
  await Promise.resolve();

  throw new SurfaceUnavailableError("notifications");
}

export function useNotifications() {
  return useQuery({
    queryKey: NOTIFICATIONS_QUERY_KEY,
    queryFn: loadNotifications,
    retry: false,
  });
}

export function useUnreadNotificationCount() {
  const { data } = useNotifications();

  return data?.unread ?? 0;
}

/**
 * @returns Nothing; the desktop app has no notifications to mark.
 */
export async function markAllNotificationsRead(): Promise<void> {
  await Promise.resolve();

  throw new SurfaceUnavailableError("notifications");
}

export function useMarkAllNotificationsRead() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: markAllNotificationsRead,
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: NOTIFICATIONS_QUERY_KEY,
      });
    },
  });
}

/**
 * @param _id The notification to mark read; the desktop app has none to mark.
 * @returns Nothing.
 */
export async function markNotificationRead(_id: string): Promise<void> {
  await Promise.resolve();

  throw new SurfaceUnavailableError("notifications");
}

export function useMarkNotificationRead() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: markNotificationRead,
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: NOTIFICATIONS_QUERY_KEY,
      });
    },
  });
}
