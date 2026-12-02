import { describe, expect, test } from "bun:test";

import {
  CodePasteError,
  clockText,
  isAtAskTime,
  loadWaits,
  pasteCode,
  remainingMs,
} from "./code-wait-api.ts";
import type { CodeWait } from "./code-wait-api.ts";
import { SurfaceUnavailableError } from "./desktop-features.ts";

const wait: CodeWait = {
  applicationId: "application-1",
  askAt: 1000,
  attemptId: null,
  company: "Example Labs",
  expiresAt: 601_000,
  id: "wait-1",
  startedAt: 500,
  title: "Software Engineer",
};

async function codeWaitRefusal<Result>(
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

  throw new Error("the code-wait adapter answered instead of refusing");
}

describe("the code-wait adapter", () => {
  test("loading the waits answers unavailable, never no waits", async () => {
    const failure = await codeWaitRefusal(loadWaits);

    expect(failure.surface).toBe("code-wait");
    expect(failure.status).toBe("unavailable");
  });

  test("pasting a code answers unavailable", async () => {
    const failure = await codeWaitRefusal(async () =>
      pasteCode({ code: "ABCD1234", waitId: "wait-1" }),
    );

    expect(failure.surface).toBe("code-wait");
  });

  test("keeps Overture's countdown helpers for the copied cards", () => {
    expect(clockText(0)).toBe("0:00");
    expect(clockText(65_000)).toBe("1:05");
    expect(remainingMs(wait, 1000)).toBe(600_000);
    expect(remainingMs(wait, 601_000)).toBe(0);
    expect(remainingMs(wait, 900_000)).toBe(0);
    expect(isAtAskTime(wait, 999)).toBe(false);
    expect(isAtAskTime(wait, 1000)).toBe(true);
  });

  test("keeps the paste outcome the home page reads", () => {
    const failure = new CodePasteError("expired");

    expect(failure).toBeInstanceOf(Error);
    expect(failure.name).toBe("CodePasteError");
    expect(failure.outcome).toBe("expired");
  });
});
