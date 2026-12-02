import { describe, expect, test } from "bun:test";

import type {
  ApplicationDetail as EngineDetail,
  ApplicationSummary,
} from "@overture/shared";

import { createEngineClient } from "./engine-client.ts";
import {
  STAGE_KEYS,
  applicationDetailOf,
  boardCardOf,
  boardOf,
  fetchApplicationWith,
  fetchBoardWith,
} from "./board-api.ts";

const NOW = Date.parse("2026-12-02T12:00:00.000Z");

const summary: ApplicationSummary = {
  ats: "greenhouse",
  company: "Example Co",
  id: "app-1",
  jobId: "job-1",
  needsYouReason: null,
  place: "Example City",
  score: 88,
  state: "ready",
  stateChangedAt: "2026-11-30T12:00:00.000Z",
  submittedAt: null,
  title: "Engineer",
};

const detail: EngineDetail = {
  ...summary,
  answers: [
    {
      fieldId: "f-1",
      flagged: false,
      label: "Email",
      required: true,
      source: "fact",
      value: "person@example.test",
    },
  ],
  applyUrl: "https://boards.example.test/jobs/1",
  approvedHash: null,
  documents: [],
  timeline: [
    {
      at: "2026-11-30T12:00:00.000Z",
      id: "ev-1",
      kind: "prepared",
      summary: "Card prepared",
    },
  ],
};

function urlOf(input: RequestInfo | URL): string {
  if (input instanceof URL) {
    return input.href;
  }

  return input instanceof Request ? input.url : input;
}

function clientAnswering(
  answer: ApplicationSummary[] | EngineDetail,
  calls: { method: string; path: string }[] = [],
) {
  return createEngineClient({
    baseUrl: "http://engine.test",
    token: "test-token",
    fetch: async (input, init) => {
      calls.push({
        method: init?.method ?? "GET",
        path: new URL(urlOf(input)).pathname,
      });
      await Promise.resolve();

      return Response.json(answer);
    },
  });
}

describe("board-api", () => {
  test("maps an engine state to Overture's stage and status", () => {
    const card = boardCardOf(summary, NOW);

    expect(card.stage).toBe("ready");
    expect(card.status).toBe("ready");
    expect(card.ageDays).toBe(2);
    expect(card.strong).toBe(true);
    expect(card.salary).toBeNull();
    expect(card.sendsAt).toBeNull();
  });

  test("builds one column per Overture stage and hides prepping applications", () => {
    const board = boardOf(
      [
        summary,
        {
          ...summary,
          id: "app-2",
          state: "submitted",
          submittedAt: "2026-12-01T00:00:00.000Z",
        },
        { ...summary, id: "app-3", state: "prepping" },
      ],
      NOW,
    );

    expect(board.columns).toHaveLength(STAGE_KEYS.length);
    expect(board.total).toBe(2);
    expect(
      board.columns.find((column) => column.stage === "applied")?.cards[0]?.id,
    ).toBe("app-2");
  });

  test("fetches the application list from the engine", async () => {
    const calls: { method: string; path: string }[] = [];

    const client = clientAnswering(
      [
        {
          ats: summary.ats,
          company: summary.company,
          id: summary.id,
          jobId: summary.jobId,
          needsYouReason: null,
          place: summary.place,
          score: summary.score,
          state: summary.state,
          stateChangedAt: summary.stateChangedAt,
          submittedAt: null,
          title: summary.title,
        },
      ],
      calls,
    );

    const board = await fetchBoardWith(client);

    expect(calls).toEqual([{ method: "GET", path: "/api/v1/applications" }]);
    expect(board.total).toBe(1);
  });

  test("fetches one detail and keeps unavailable panels honestly empty", async () => {
    const calls: { method: string; path: string }[] = [];

    const client = clientAnswering(
      {
        answers: detail.answers,
        applyUrl: detail.applyUrl,
        approvedHash: null,
        ats: detail.ats,
        company: detail.company,
        documents: [],
        id: detail.id,
        jobId: detail.jobId,
        needsYouReason: null,
        place: detail.place,
        score: detail.score,
        state: detail.state,
        stateChangedAt: detail.stateChangedAt,
        submittedAt: null,
        timeline: [
          {
            at: "2026-11-30T12:00:00.000Z",
            id: "ev-1",
            kind: "prepared",
            summary: "Card prepared",
          },
        ],
        title: detail.title,
      },
      calls,
    );

    const mapped = await fetchApplicationWith("app-1", client);

    expect(calls).toEqual([
      { method: "GET", path: "/api/v1/applications/app-1" },
    ]);
    expect(mapped.dossier).toBeNull();
    expect(mapped.mail).toEqual([]);
    expect(mapped.screenshots).toEqual([]);
    expect(mapped.snapshot).toBeNull();
    expect(mapped.timeline[0]?.detail).toBe("Card prepared");
  });

  test("maps a submitted card's answers into the as-sent snapshot", () => {
    const submitted: EngineDetail = {
      ...detail,
      state: "submitted",
      submittedAt: "2026-12-01T00:00:00.000Z",
    };

    const mapped = applicationDetailOf(submitted, NOW);

    expect(mapped.snapshot?.answers[0]?.answer).toBe("person@example.test");
    expect(mapped.snapshot?.resume).toBeNull();
  });
});
