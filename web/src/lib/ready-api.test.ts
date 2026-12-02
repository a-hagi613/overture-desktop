import { describe, expect, test } from "bun:test";

import type { ApplicationDetail as EngineDetail } from "@overture/shared";

import { createEngineClient } from "./engine-client.ts";
import { fetchReady, readyOf } from "./ready-api.ts";

type JsonValue = object | string | number | boolean | null;

const summary = {
  ats: "greenhouse" as const,
  company: "Example Co",
  id: "app-1",
  jobId: "job-1",
  needsYouReason: null,
  place: "Example City",
  score: 91,
  state: "ready" as const,
  stateChangedAt: "2026-12-01T12:00:00.000Z",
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
    {
      fieldId: "f-2",
      flagged: false,
      label: "Why us",
      required: false,
      source: "writing",
      value: "Because the work is real.",
    },
  ],
  applyUrl: "https://boards.example.test/jobs/1",
  approvedHash: null,
  documents: [
    {
      body: "First line.\nSecond line.",
      kind: "cover_letter",
    },
  ],
  timeline: [],
};

function urlOf(input: RequestInfo | URL): string {
  if (input instanceof URL) {
    return input.href;
  }

  return input instanceof Request ? input.url : input;
}

function clientAnswering(answers: JsonValue[], calls: string[] = []) {
  let index = 0;

  return createEngineClient({
    baseUrl: "http://engine.test",
    token: "test-token",
    fetch: async (input) => {
      calls.push(urlOf(input));

      const answer = answers[index] ?? answers.at(-1);
      index += 1;

      await Promise.resolve();

      return Response.json(answer ?? null);
    },
  });
}

describe("ready-api", () => {
  test("maps the engine detail to a Ready card and its answers hash", () => {
    const ready = readyOf([detail]);

    expect(ready.ready).toBe(1);
    expect(ready.approved).toBe(0);
    expect(ready.cards[0]?.plan?.postingTitle).toBe("Engineer");
    expect(ready.cards[0]?.plan?.planSha256.length).toBeGreaterThanOrEqual(16);
    expect(ready.cards[0]?.plan?.hasGeneratedProse).toBe(true);
    expect(ready.cards[0]?.plan?.coverLetter).toEqual([
      "First line.",
      "Second line.",
    ]);
    expect(ready.cards[0]?.plan?.resume).toBeNull();
    expect(ready.cards[0]?.plan?.answers[1]?.source).toBe("open_text");
  });

  test("shows the cover letter and why-us documents as drafted prose answers", () => {
    const ready = readyOf([
      {
        ...detail,
        documents: [
          ...detail.documents,
          { body: "Why this company.", kind: "why_us" },
        ],
      },
    ]);

    const answers = ready.cards[0]?.plan?.answers ?? [];

    const cover = answers.find(
      (answer) => answer.questionId === "doc:cover_letter",
    );

    const why = answers.find((answer) => answer.questionId === "doc:why_us");

    expect(cover?.coverLetter).toBe(true);
    expect(cover?.answer).toBe("First line.\nSecond line.");
    expect(cover?.source).toBe("open_text");
    expect(cover?.byUser).toBe(false);
    expect(why?.coverLetter).toBe(false);
    expect(why?.answer).toBe("Why this company.");
  });

  test("skips applications that are not on the Ready screen", () => {
    const ready = readyOf([{ ...detail, state: "needs_you" }]);

    expect(ready.cards).toEqual([]);
  });

  test("fetches only Ready and Approved details", async () => {
    const calls: string[] = [];

    const client = clientAnswering(
      [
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
          {
            ats: summary.ats,
            company: summary.company,
            id: "app-2",
            jobId: "job-2",
            needsYouReason: null,
            place: summary.place,
            score: summary.score,
            state: "approved",
            stateChangedAt: summary.stateChangedAt,
            submittedAt: null,
            title: summary.title,
          },
          {
            ats: summary.ats,
            company: summary.company,
            id: "app-3",
            jobId: "job-3",
            needsYouReason: "missing_answer",
            place: summary.place,
            score: summary.score,
            state: "needs_you",
            stateChangedAt: summary.stateChangedAt,
            submittedAt: null,
            title: summary.title,
          },
        ],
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
          state: "ready",
          stateChangedAt: detail.stateChangedAt,
          submittedAt: null,
          timeline: [],
          title: detail.title,
        },
        {
          answers: detail.answers,
          applyUrl: detail.applyUrl,
          approvedHash: null,
          ats: detail.ats,
          company: detail.company,
          documents: [],
          id: "app-2",
          jobId: "job-2",
          needsYouReason: null,
          place: detail.place,
          score: detail.score,
          state: "approved",
          stateChangedAt: detail.stateChangedAt,
          submittedAt: null,
          timeline: [],
          title: detail.title,
        },
      ],
      calls,
    );

    const ready = await fetchReady(client);

    expect(calls.map((url) => new URL(url).pathname)).toEqual([
      "/api/v1/applications",
      "/api/v1/applications/app-1",
      "/api/v1/applications/app-2",
    ]);
    expect(ready.ready).toBe(1);
    expect(ready.approved).toBe(1);
  });
});
