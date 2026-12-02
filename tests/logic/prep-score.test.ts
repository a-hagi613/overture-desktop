import { describe, expect, test } from "bun:test";

import type { AiBatchRequest, AiClient } from "@overture/engine/ai/client";
import {
  orderReady,
  parseScoreReply,
  scoreCards,
  scoreOf,
  scoreRequestFor,
  SCORE_SCORER_VERSION,
} from "@overture/engine/prep/score";

const candidate = {
  resume: "Five years as a backend engineer building Go and Postgres services.",
  targets: "roles: Backend; places: Ottawa, Remote",
};

const jobs = [
  {
    id: "job-a",
    title: "Senior Backend Engineer",
    company: "Example Logistics",
    location: "Ottawa, Canada",
    description: "Build Go services on Postgres.",
  },
  {
    id: "job-b",
    title: "Registered Nurse",
    company: "Example Health",
    location: "Toronto, Canada",
    description: "Provide direct patient care.",
  },
  {
    id: "job-c",
    title: "Backend Engineer",
    company: "Example Retail",
    location: "Remote",
    description: "Maintain a Python service.",
  },
];

interface Grade {
  role_fit: number;
  skills: number;
  level: number;
  logistics: number;
}

const TOP: Grade = { level: 20, logistics: 10, role_fit: 40, skills: 30 };
const WRONG_FIELD: Grade = { level: 4, logistics: 0, role_fit: 0, skills: 0 };
const ADJACENT: Grade = { level: 4, logistics: 0, role_fit: 30, skills: 10 };

function replyFor(grade: Grade, blockers: string[]): string {
  return JSON.stringify({
    ...grade,
    blockers,
    reasons: ["A concrete reason from the posting.", "A second reason."],
  });
}

function batchClient(
  results: readonly { customId: string; text: string | null }[],
): AiClient & { submitted: AiBatchRequest[] } {
  const submitted: AiBatchRequest[] = [];

  return {
    submitted,
    message: async () => {
      await Promise.resolve();

      throw new Error("no single calls in this test");
    },
    batch: async (requests) => {
      const accepted = await Promise.resolve(requests);

      submitted.push(...accepted);

      return { id: accepted.length === 0 ? null : "batch-1", status: "ended" };
    },
    batchResults: async (batchId) => {
      const customIds = await Promise.resolve(
        results.map((result) => result.customId),
      );

      return customIds.map((customId) => {
        const result = results.find((entry) => entry.customId === customId);

        return {
          customId,
          ok: result?.text !== null && result !== undefined,
          text: result?.text ?? null,
          batchId,
        };
      });
    },
    pauseState: () => ({ paused: false, reason: null }),
    resume: () => undefined,
  };
}

describe("§8 step 6: scoring schema", () => {
  test("sums the four anchored sub-scores in code", () => {
    const parsed = parseScoreReply(
      JSON.stringify({
        blockers: [],
        level: 20,
        logistics: 10,
        reasons: ["one", "two"],
        role_fit: 40,
        skills: 30,
      }),
    );

    expect(parsed).not.toBeNull();
    expect(
      scoreOf(parsed ?? { level: 0, logistics: 0, role_fit: 0, skills: 0 }),
    ).toBe(100);
  });

  test("rejects a reply outside the anchors instead of coercing it", () => {
    expect(
      parseScoreReply(
        JSON.stringify({
          blockers: [],
          level: 19,
          logistics: 10,
          reasons: ["one", "two"],
          role_fit: 40,
          skills: 30,
        }),
      ),
    ).toBeNull();
    expect(parseScoreReply("a score of 90")).toBeNull();
    expect(parseScoreReply(null)).toBeNull();
  });

  test("the request is the v1 prompt with the job after the candidate", () => {
    const request = scoreRequestFor({
      customId: "score-0",
      candidate,
      job: jobs[0] ?? {
        id: "job-a",
        title: "t",
        company: "c",
        location: "l",
        description: "d",
      },
    });

    expect(SCORE_SCORER_VERSION).toBe("score-v1");
    expect(request.system).toContain("role_fit");
    expect(request.purpose).toBe("prep_score");
    expect(request.user).toContain("JOB:");
    expect(request.cachePrefix).toContain("CANDIDATE RESUME:");
  });
});

describe("§8 step 6: batch scoring orders the queue only", () => {
  test("one batch scores every ready card", async () => {
    const ai = batchClient([
      { customId: "score-0", text: replyFor(TOP, []) },
      { customId: "score-1", text: replyFor(WRONG_FIELD, ["wrong_field"]) },
      { customId: "score-2", text: replyFor(ADJACENT, []) },
    ]);

    const scores = await scoreCards({ ai, candidate, jobs });

    expect(ai.submitted.length).toBe(3);
    expect(
      ai.submitted.every((request) => request.purpose === "prep_score"),
    ).toBe(true);

    const sorted = [...scores.entries()].toSorted((left, right) =>
      left[0].localeCompare(right[0]),
    );

    expect(sorted).toEqual([
      ["job-a", 100],
      ["job-b", 4],
      ["job-c", 44],
    ]);
  });

  test("an errored member leaves its card unscored, never guessed", async () => {
    const ai = batchClient([
      { customId: "score-0", text: replyFor(TOP, []) },
      { customId: "score-1", text: null },
    ]);

    const scores = await scoreCards({ ai, candidate, jobs: jobs.slice(0, 2) });

    expect(scores.get("job-a")).toBe(100);
    expect(scores.has("job-b")).toBe(false);
  });

  test("ordering keeps every card, including unscored and blocked ones", () => {
    const cards = [
      { id: "a", score: 40 },
      { id: "b", score: null },
      { id: "c", score: 90 },
      { id: "d", score: 40 },
    ];

    const ordered = orderReady(cards);

    expect(ordered.map((card) => card.id)).toEqual(["c", "a", "d", "b"]);
    expect(ordered.length).toBe(cards.length);
    expect(cards.map((card) => card.id)).toEqual(["a", "b", "c", "d"]);
  });

  test("scores with one Haiku call per card when the batch route is not there", async () => {
    const asked: string[] = [];

    const direct: AiClient = {
      batch: async () => {
        await Promise.resolve();

        throw new Error(
          "batches go through the server; a direct development key has no batch route",
        );
      },
      batchResults: async () => await Promise.resolve([]),
      message: async (request) => {
        const reply = await Promise.resolve(
          request.user.includes("Registered Nurse")
            ? replyFor(WRONG_FIELD, ["wrong_field"])
            : replyFor(TOP, []),
        );

        asked.push(request.user);

        return {
          model: "claude-haiku-5-5",
          text: reply,
          tokensIn: 10,
          tokensOut: 10,
        };
      },
      pauseState: () => ({ paused: false, reason: null }),
      resume: () => undefined,
    };

    const scores = await scoreCards({
      ai: direct,
      candidate,
      jobs: jobs.slice(0, 2),
    });

    expect(asked).toHaveLength(2);
    expect(scores.get("job-a")).toBe(100);
    expect(scores.get("job-b")).toBe(4);
  });

  test("an unavailable model leaves every score null and the order unchanged", async () => {
    const failing: AiClient = {
      ...batchClient([]),
      batch: async () => {
        await Promise.resolve();

        throw new Error("429");
      },
    };

    const scores = await scoreCards({ ai: failing, candidate, jobs });

    expect(scores.size).toBe(0);
    expect(
      orderReady([
        { id: "a", score: null },
        { id: "b", score: null },
      ]).map((card) => card.id),
    ).toEqual(["a", "b"]);
  });
});
