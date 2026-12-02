import { describe, expect, test } from "bun:test";

import type { ApplicationDetail } from "@overture/shared";

import { answerSource } from "../../web/src/lib/answer-source.ts";
import { ageDaysSince } from "../../web/src/lib/tracker-lanes.ts";
import { defaultTabFor, tabsFor } from "../../web/src/lib/board-tabs.ts";

function detail(overrides: Partial<ApplicationDetail>): ApplicationDetail {
  const base: ApplicationDetail = {
    answers: [],
    approvedHash: null,
    applyUrl: "https://boards.example.test/job/1",
    ats: "greenhouse",
    company: "Example Labs",
    documents: [],
    id: "app-one",
    jobId: "job-one",
    needsYouReason: null,
    place: "Remote",
    score: 82,
    state: "ready",
    stateChangedAt: "2026-12-01T10:00:00.000Z",
    submittedAt: null,
    timeline: [],
    title: "Platform engineer",
    ...overrides,
  };

  return base;
}

const timelineEvent = {
  at: "2026-12-01T10:00:00.000Z",
  id: "ev-1",
  kind: "application.created",
  summary: "Prepared for review",
};

const answer = {
  fieldId: "auth",
  flagged: false,
  label: "Work authorization",
  source: "fact" as const,
  value: "Yes",
};

describe("the sheet's tabs (tabsFor)", () => {
  test("a detail with no data has no tabs", () => {
    expect(tabsFor(detail({}))).toEqual([]);
  });

  test("Timeline appears when the application has events", () => {
    expect(tabsFor(detail({ timeline: [timelineEvent] }))).toEqual([
      "timeline",
    ]);
  });

  test("Answers appears only when there are answers", () => {
    expect(tabsFor(detail({ answers: [answer] }))).toEqual(["answers"]);
  });

  test("Cover letter appears for a letter, but not for the dossier alone", () => {
    expect(
      tabsFor(detail({ documents: [{ body: "Hello", kind: "cover_letter" }] })),
    ).toEqual(["cover"]);
    expect(
      tabsFor(detail({ documents: [{ body: "Sent", kind: "dossier" }] })),
    ).toEqual(["proof"]);
  });

  test("Proof appears for a dossier, or for a state where the Live view has something to show", () => {
    expect(
      tabsFor(detail({ documents: [{ body: "Sent", kind: "dossier" }] })),
    ).toEqual(["proof"]);
    expect(tabsFor(detail({ state: "needs_you" }))).toEqual(["proof"]);
    expect(tabsFor(detail({ state: "approved" }))).toEqual(["proof"]);
    expect(tabsFor(detail({ state: "ready" }))).toEqual([]);
    expect(tabsFor(detail({ state: "closed" }))).toEqual([]);
  });

  test("the tabs keep Overture's order when all have data", () => {
    expect(
      tabsFor(
        detail({
          answers: [answer],
          documents: [
            { body: "Letter", kind: "cover_letter" },
            { body: "Sent", kind: "dossier" },
          ],
          state: "submitted",
          timeline: [timelineEvent],
        }),
      ),
    ).toEqual(["timeline", "answers", "cover", "proof"]);
  });
});

describe("the tab the sheet opens on (defaultTabFor)", () => {
  test("a needs_you card opens on Proof, where the Live view waits for the person", () => {
    const needsYou = detail({ state: "needs_you", timeline: [timelineEvent] });

    expect(defaultTabFor(needsYou, tabsFor(needsYou))).toBe("proof");
  });

  test("other cards open on their first tab", () => {
    const submitted = detail({
      answers: [answer],
      state: "submitted",
      timeline: [timelineEvent],
    });

    expect(defaultTabFor(submitted, tabsFor(submitted))).toBe("timeline");
  });
});

describe("the card's age (ageDaysSince)", () => {
  const now = Date.parse("2026-12-02T10:00:00.000Z");

  test("counts whole days since the state last changed", () => {
    expect(ageDaysSince("2026-12-01T10:00:00.000Z", now)).toBe(1);
    expect(ageDaysSince("2026-11-28T11:00:00.000Z", now)).toBe(3);
  });

  test("a change later than now counts as zero days, never negative", () => {
    expect(ageDaysSince("2026-12-03T10:00:00.000Z", now)).toBe(0);
  });
});

describe("the answer's source chip (answerSource)", () => {
  test("saved facts and the question bank read as solid saved answers", () => {
    expect(answerSource({ source: "fact" })).toEqual({
      label: "From your saved answers",
      variant: "solid",
    });
    expect(answerSource({ source: "bank" })).toEqual({
      label: "From your saved answers",
      variant: "solid",
    });
  });

  test("writing reads as from the resume", () => {
    expect(answerSource({ source: "writing" })).toEqual({
      label: "From your resume",
      variant: "solid",
    });
  });

  test("typed, guessed and blank answers read as dashed", () => {
    expect(answerSource({ source: "user" })).toEqual({
      label: "Typed here",
      variant: "dashed",
    });
    expect(answerSource({ source: "guess" })).toEqual({
      label: "Guessed, check it",
      variant: "dashed",
    });
    expect(answerSource({ source: "blank" })).toEqual({
      label: "Not answered yet",
      variant: "dashed",
    });
  });
});
