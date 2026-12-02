import { describe, expect, test } from "bun:test";

import { SurfaceUnavailableError } from "./desktop-features.ts";
import {
  attachmentHref,
  loadApplyEmail,
  loadMailbox,
  loadThread,
  loadThreads,
  markMessageRead,
  saveApplyEmail,
  threadRowSchema,
} from "./inbox-api.ts";

async function inboxRefusal<Result>(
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

  throw new Error("the inbox adapter answered instead of refusing");
}

describe("the inbox adapter", () => {
  test("loading the threads answers unavailable, never an empty inbox", async () => {
    const failure = await inboxRefusal(loadThreads);

    expect(failure.surface).toBe("inbox");
    expect(failure.status).toBe("unavailable");
    expect(failure.reason).toBe("surface_disabled");
  });

  test("loading one thread answers unavailable", async () => {
    const failure = await inboxRefusal(async () => loadThread("thread-1"));

    expect(failure.surface).toBe("inbox");
  });

  test("marking a message read answers unavailable", async () => {
    const failure = await inboxRefusal(async () =>
      markMessageRead("message-1"),
    );

    expect(failure.surface).toBe("inbox");
  });

  test("the forwarding mailbox answers unavailable", async () => {
    const failure = await inboxRefusal(loadMailbox);

    expect(failure.surface).toBe("inbox");
  });

  test("the apply email answers unavailable and saves nothing", async () => {
    expect((await inboxRefusal(loadApplyEmail)).surface).toBe("inbox");
    expect((await inboxRefusal(async () => saveApplyEmail(true))).surface).toBe(
      "inbox",
    );
  });

  test("keeps Overture's thread row shape and attachment route", () => {
    const row = threadRowSchema.parse({
      applicationId: null,
      classification: null,
      company: "Example Labs",
      id: "thread-1",
      lastMessageAt: 1,
      needsChecking: false,
      snippet: "Thanks for applying.",
      subject: "Application received",
      title: "Software Engineer",
      unread: true,
    });

    expect(row.company).toBe("Example Labs");
    expect(attachmentHref("attachment 1")).toBe(
      "/api/attachments/attachment%201",
    );
  });
});
