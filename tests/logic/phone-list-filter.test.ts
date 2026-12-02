import { describe, expect, test } from "bun:test";

import type { ApplicationSummary } from "@overture/shared/api";

import { applicationsForList } from "../../web/src/phone/list-filter.ts";

/**
 * The phone's lists (`docs/SPEC.md` §9, §13). They must match the board's grouping: a confirmed application is a
 * submitted one, and `maybe_submitted` belongs in Needs you. A list that asks for one state name hides both.
 * @param id The application id.
 * @param state Its state.
 * @param changedAt When the state changed.
 * @param score Its score, when it has one.
 * @returns One fake summary.
 */
function application(
  id: string,
  state: ApplicationSummary["state"],
  changedAt: string,
  score: number | null = null,
): ApplicationSummary {
  return {
    id,
    jobId: `job-${id}`,
    company: "Example Co",
    title: `Role ${id}`,
    place: "Remote",
    ats: "greenhouse",
    state,
    score,
    needsYouReason: null,
    stateChangedAt: changedAt,
    submittedAt: null,
  };
}

const OLD = "2026-11-30T08:00:00.000Z";
const NEW = "2026-12-02T08:00:00.000Z";

describe("phone list states", () => {
  test("Submitted shows submitted and confirmed cards, newest first", () => {
    const items = [
      application("old-submitted", "submitted", OLD),
      application("new-confirmed", "confirmed", NEW),
      application("ready", "ready", NEW),
    ];

    expect(
      applicationsForList(items, "submitted").map((item) => item.id),
    ).toEqual(["new-confirmed", "old-submitted"]);
  });

  test("Needs you shows needs_you and maybe_submitted cards", () => {
    const items = [
      application("captcha", "needs_you", OLD),
      application("unknown-result", "maybe_submitted", NEW),
      application("submitted", "submitted", NEW),
    ];

    expect(
      applicationsForList(items, "needs_you").map((item) => item.id),
    ).toEqual(["unknown-result", "captcha"]);
  });

  test("Ready keeps the engine's score order", () => {
    const items = [
      application("low", "ready", NEW, 40),
      application("high", "ready", OLD, 90),
      application("none", "ready", NEW, null),
    ];

    expect(applicationsForList(items, "ready").map((item) => item.id)).toEqual([
      "high",
      "low",
      "none",
    ]);
  });

  test("cards outside the list's states are left out without changing the input", () => {
    const items = [
      application("closed", "closed", NEW),
      application("discovered", "discovered", NEW),
      application("ready", "ready", NEW),
    ];

    const before = items.map((item) => item.id);

    expect(applicationsForList(items, "submitted")).toEqual([]);

    expect(items.map((item) => item.id)).toEqual(before);
  });
});
