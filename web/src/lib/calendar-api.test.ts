import { describe, expect, test } from "bun:test";

import {
  CALENDAR_KINDS,
  CALENDAR_STAGES,
  loadCalendar,
} from "./calendar-api.ts";
import { SurfaceUnavailableError } from "./desktop-features.ts";

async function calendarRefusal<Result>(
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

  throw new Error("the calendar adapter answered instead of refusing");
}

describe("the calendar adapter", () => {
  test("keeps Overture's kinds and stages for the copied grid", () => {
    expect([...CALENDAR_KINDS]).toStrictEqual([
      "sent",
      "stage",
      "checkin",
      "interview",
    ]);
    expect([...CALENDAR_STAGES]).toStrictEqual([
      "applied",
      "screening",
      "interviewing",
      "offer",
      "closed",
    ]);
  });

  test("loading a window answers unavailable, never empty days", async () => {
    const failure = await calendarRefusal(async () =>
      loadCalendar({ from: 0, to: 1 }, "UTC"),
    );

    expect(failure.surface).toBe("calendar");
    expect(failure.status).toBe("unavailable");
  });
});
