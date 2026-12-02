import { describe, expect, test } from "bun:test";

import { SurfaceUnavailableError } from "./desktop-features.ts";
import {
  NOTIFICATIONS_QUERY_KEY,
  loadNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from "./notifications-api.ts";

async function notificationRefusal<Result>(
  run: () => Promise<Result>,
): Promise<SurfaceUnavailableError> {
  try {
    await run();
  } catch (error) {
    if (error instanceof SurfaceUnavailableError) {
      return error;
    }

    throw new Error(
      `expected a SurfaceUnavailableError, got ${String(error)}`,
      {
        cause: error,
      },
    );
  }

  throw new Error("the notifications adapter answered instead of refusing");
}

describe("the notifications adapter", () => {
  test("keeps the cache key the nav and the page share", () => {
    expect([...NOTIFICATIONS_QUERY_KEY]).toStrictEqual(["notifications"]);
  });

  test("loading the notifications answers unavailable, never an empty list", async () => {
    const failure = await notificationRefusal(loadNotifications);

    expect(failure.surface).toBe("notifications");
    expect(failure.status).toBe("unavailable");
    expect(failure.reason).toBe("surface_disabled");
  });

  test("marking every notification read answers unavailable", async () => {
    const failure = await notificationRefusal(markAllNotificationsRead);

    expect(failure.surface).toBe("notifications");
  });

  test("marking one notification read answers unavailable", async () => {
    const failure = await notificationRefusal(async () =>
      markNotificationRead("notification-1"),
    );

    expect(failure.surface).toBe("notifications");
  });
});
