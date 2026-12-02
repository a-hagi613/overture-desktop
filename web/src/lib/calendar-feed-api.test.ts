import { describe, expect, test } from "bun:test";

import {
  CALENDAR_FEED_QUERY_KEY,
  issueCalendarFeed,
  loadCalendarFeed,
  revokeCalendarFeed,
} from "./calendar-feed-api.ts";
import { SurfaceUnavailableError } from "./desktop-features.ts";

async function feedRefusal<Result>(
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

  throw new Error("the calendar-feed adapter answered instead of refusing");
}

describe("the calendar-feed adapter", () => {
  test("keeps the cache key the settings card and the mutation share", () => {
    expect([...CALENDAR_FEED_QUERY_KEY]).toStrictEqual(["calendar-feed"]);
  });

  test("reading the feed answers unavailable, never an off status", async () => {
    const failure = await feedRefusal(loadCalendarFeed);

    expect(failure.surface).toBe("calendar-feed");
  });

  test("turning the feed on answers unavailable", async () => {
    const failure = await feedRefusal(issueCalendarFeed);

    expect(failure.surface).toBe("calendar-feed");
  });

  test("turning the feed off answers unavailable", async () => {
    const failure = await feedRefusal(revokeCalendarFeed);

    expect(failure.surface).toBe("calendar-feed");
  });
});
