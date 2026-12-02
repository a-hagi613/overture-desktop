import { describe, expect, test } from "bun:test";

import type { AiCallRequest, AiClient } from "@overture/engine/ai/client";
import { AiBudgetExhaustedError } from "@overture/engine/ai/client";
import type { ScoreJobInput } from "@overture/engine/prep/score";
import {
  orderReady,
  parseScoreReply,
  SCORE_CONCURRENCY,
  scoreCards,
  scoreCardsDetailed,
  scoreOf,
  scoreRequestFor,
  SCORE_SCORER_VERSION,
  SCORE_SYSTEM_PROMPT,
  scoreTargetsLine,
  WORK_MODE_MATCH_BONUS,
  WORK_MODE_MISMATCH_PENALTY,
  workModeScore,
} from "@overture/engine/prep/score";

const candidate = {
  resume: "Five years as a backend engineer building Go and Postgres services.",
  targets: "roles: Backend; places: Ottawa, Remote",
};

const jobA: ScoreJobInput = {
  company: "Example Logistics",
  description: "Build Go services on Postgres.",
  id: "job-a",
  location: "Ottawa, Canada",
  title: "Senior Backend Engineer",
};

const jobs: readonly ScoreJobInput[] = [
  jobA,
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

/**
 * A client that answers one call per job, keyed by the exact prompt it receives.
 * @param replies One reply per prompt, or null to fail that call.
 * @returns The client and the requests it saw.
 */
function messageClient(
  replies: Readonly<Record<string, string | null>>,
): AiClient & { calls: AiCallRequest[] } {
  const calls: AiCallRequest[] = [];

  return {
    calls,
    batch: async () => await Promise.resolve({ id: null, status: "ended" }),
    batchResults: async () => await Promise.resolve([]),
    message: async (request) => {
      calls.push(request);

      const reply = await Promise.resolve(replies[request.user] ?? null);

      if (reply === null) {
        throw new Error("the model could not be reached");
      }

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
}

/**
 * The prompt a scoring call carries for one job.
 * @param job The job.
 * @returns The user text the worker sends.
 */
function replyKey(job: ScoreJobInput): string {
  const request = scoreRequestFor({
    customId: `score-${job.id}`,
    candidate,
    job,
  });

  return `${request.cachePrefix}\n\n${request.user}`;
}

describe("§8 step 6: scoring schema", () => {
  test("four numbers are the whole reply, and they sum in code", () => {
    const parsed = parseScoreReply(
      JSON.stringify({ level: 20, logistics: 10, role_fit: 40, skills: 30 }),
    );

    expect(parsed).not.toBeNull();
    expect(
      scoreOf(parsed ?? { level: 0, logistics: 0, role_fit: 0, skills: 0 }),
    ).toBe(100);
  });

  test("a reply that still carries prose scores the same, because prose is ignored", () => {
    // An older prompt's reply, or a model that volunteers reasons: the numbers still count.
    const parsed = parseScoreReply(
      JSON.stringify({
        blockers: ["wrong_field"],
        level: 4,
        logistics: 5,
        reasons: [
          "The posting asks for territory ownership and a quota, which the resume never shows.",
          "A second reason.",
        ],
        role_fit: 0,
        skills: 0,
      }),
    );

    expect(
      scoreOf(parsed ?? { level: 0, logistics: 0, role_fit: 0, skills: 0 }),
    ).toBe(9);
  });

  test("rejects a reply outside the anchors instead of coercing it", () => {
    expect(
      parseScoreReply(
        JSON.stringify({ level: 19, logistics: 10, role_fit: 40, skills: 30 }),
      ),
    ).toBeNull();
    expect(
      parseScoreReply(
        JSON.stringify({ level: 20, logistics: 10, role_fit: 40 }),
      ),
    ).toBeNull();
    expect(parseScoreReply("a score of 90")).toBeNull();
    expect(parseScoreReply(null)).toBeNull();
  });

  test("the prompt asks for the four numbers and no prose", () => {
    expect(SCORE_SYSTEM_PROMPT).not.toContain("reasons");
    expect(SCORE_SYSTEM_PROMPT).not.toContain("blockers");

    for (const key of ["role_fit", "skills", "level", "logistics"]) {
      expect(SCORE_SYSTEM_PROMPT).toContain(key);
    }
  });

  test("the output budget fits four numbers, so a long posting cannot truncate the reply", () => {
    const request = scoreRequestFor({
      customId: "score-job-a",
      candidate,
      job: {
        ...(jobs[0] ?? jobA),
        description: "A long posting. ".repeat(500),
      },
    });

    // The reply is ~40 tokens of JSON whatever the posting says; the budget leaves room and truncation stops
    // being possible (a truncated reply is no score at all, which is how every card used to end up unscored).
    expect(request.maxTokens).toBeGreaterThanOrEqual(100);
    expect(request.maxTokens).toBeLessThanOrEqual(400);
  });

  test("a truncated reply is no score, never a guess", () => {
    expect(
      parseScoreReply('{"role_fit":0,"skills":0,"level":4,"logist'),
    ).toBeNull();
  });

  test("the request is the scoring prompt with the job after the candidate", () => {
    const request = scoreRequestFor({
      customId: "score-0",
      candidate,
      job: jobs[0] ?? jobA,
    });

    expect(SCORE_SCORER_VERSION).toBe("score-v2");
    expect(request.system).toContain("role_fit");
    expect(request.purpose).toBe("prep_score");
    expect(request.user).toContain("JOB:");
    expect(request.cachePrefix).toContain("CANDIDATE RESUME:");
  });
});

describe("§8 step 6: every card is scored in the same preparation", () => {
  test("one Haiku call per card, so a ready card already has its score", async () => {
    const ai = messageClient({
      [replyKey(jobs[0] ?? jobA)]: replyFor(TOP, []),
      [replyKey(jobs[1] ?? jobA)]: replyFor(WRONG_FIELD, ["wrong_field"]),
      [replyKey(jobs[2] ?? jobA)]: replyFor(ADJACENT, []),
    });

    const scores = await scoreCards({ ai, candidate, jobs });

    expect(ai.calls).toHaveLength(3);
    expect(ai.calls.every((call) => call.purpose === "prep_score")).toBe(true);

    const sorted = [...scores.entries()].toSorted((left, right) =>
      left[0].localeCompare(right[0]),
    );

    expect(sorted).toEqual([
      ["job-a", 100],
      ["job-b", 4],
      ["job-c", 44],
    ]);
  });

  test("keeps the four sub-scores beside the total, so Matches can show the breakdown", async () => {
    const ai = messageClient({
      [replyKey(jobA)]: replyFor(TOP, []),
    });

    const details = await scoreCardsDetailed({ ai, candidate, jobs: [jobA] });

    expect(details.get("job-a")).toEqual({
      breakdown: { level: 20, logistics: 10, roleFit: 40, skills: 30 },
      score: 100,
    });
  });

  test("the total carries the work-mode adjustment; the breakdown keeps what the model returned", async () => {
    const onsite = { ...jobA, workplace: "onsite" as const };

    const ai = messageClient({
      [replyKey(onsite)]: replyFor(TOP, []),
    });

    const details = await scoreCardsDetailed({
      ai,
      candidate,
      jobs: [onsite],
      workModes: ["remote"],
    });

    expect(details.get("job-a")).toEqual({
      breakdown: { level: 20, logistics: 10, roleFit: 40, skills: 30 },
      score: 90,
    });
  });

  test("a failed call leaves that card unscored and the others scored", async () => {
    const ai = messageClient({
      [replyKey(jobs[0] ?? jobA)]: replyFor(TOP, []),
      [replyKey(jobs[1] ?? jobA)]: null,
    });

    const scores = await scoreCards({ ai, candidate, jobs: jobs.slice(0, 2) });

    expect(scores.get("job-a")).toBe(100);
    expect(scores.has("job-b")).toBe(false);
  });

  test("calls run in parallel but never more than the cap", async () => {
    let inFlight = 0;
    let peak = 0;

    const ai: AiClient = {
      ...messageClient({}),
      message: async () => {
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        await Bun.sleep(5);
        inFlight -= 1;

        return {
          model: "claude-haiku-5-5",
          text: replyFor(TOP, []),
          tokensIn: 10,
          tokensOut: 10,
        };
      },
    };

    const many = Array.from({ length: SCORE_CONCURRENCY * 3 }, (_, index) => ({
      company: "Example",
      description: "Build things.",
      id: `job-${String(index)}`,
      location: "Remote",
      title: "Backend Engineer",
    }));

    const scores = await scoreCards({ ai, candidate, jobs: many });

    expect(scores.size).toBe(many.length);
    expect(peak).toBe(SCORE_CONCURRENCY);
  });

  test("a spent budget stops the rest of the pass instead of repeating the 429", async () => {
    let paused = false;
    let calls = 0;

    const ai: AiClient = {
      ...messageClient({}),
      message: async () => {
        calls += 1;
        paused = true;
        await Promise.resolve();

        throw new AiBudgetExhaustedError();
      },
      pauseState: () => ({ paused, reason: paused ? "budget" : null }),
    };

    const scores = await scoreCards({ ai, candidate, jobs });

    expect(scores.size).toBe(0);
    expect(calls).toBe(1);
    expect(paused).toBe(true);
  });

  test("ordering keeps every card, scored by score and unscored by posted date", () => {
    const cards = [
      { id: "a", postedAt: "2026-12-01T00:00:00.000Z", score: 40 },
      { id: "b", postedAt: "2026-12-02T00:00:00.000Z", score: null },
      { id: "c", postedAt: "2026-11-30T00:00:00.000Z", score: 90 },
      { id: "d", postedAt: "2026-11-28T00:00:00.000Z", score: 40 },
      { id: "e", postedAt: "2026-12-03T00:00:00.000Z", score: null },
    ];

    const ordered = orderReady(cards);

    expect(ordered.map((card) => card.id)).toEqual(["c", "a", "d", "e", "b"]);
    expect(ordered.length).toBe(cards.length);
    expect(cards.map((card) => card.id)).toEqual(["a", "b", "c", "d", "e"]);
  });

  test("an unavailable model leaves every score null and the order unchanged", async () => {
    const failing: AiClient = {
      ...messageClient({}),
      message: async () => {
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

describe("§7.1: work mode is a preference the matcher reads", () => {
  test("the candidate targets line names the saved roles, places and work modes", () => {
    expect(
      scoreTargetsLine({
        places: ["city:ca:ottawa"],
        roles: ["Backend Engineer", "Data engineering"],
        workModes: ["remote", "hybrid"],
      }),
    ).toBe(
      "roles: Backend Engineer, Data engineering; places: Ottawa, Canada; work modes: remote, hybrid",
    );
  });

  test("a profile with no work mode says nothing about work mode", () => {
    expect(
      scoreTargetsLine({
        places: [],
        roles: ["Backend Engineer"],
        workModes: [],
      }),
    ).toBe("roles: Backend Engineer");
  });

  test("a matching stated mode lifts the score, a different stated mode lowers it", () => {
    expect(workModeScore(60, "remote", ["remote"])).toBe(
      60 + WORK_MODE_MATCH_BONUS,
    );
    expect(workModeScore(60, "onsite", ["remote"])).toBe(
      60 - WORK_MODE_MISMATCH_PENALTY,
    );
    expect(workModeScore(60, "hybrid", ["remote", "hybrid"])).toBe(
      60 + WORK_MODE_MATCH_BONUS,
    );
  });

  test("an unstated mode and an empty preference leave the score alone", () => {
    expect(workModeScore(60, null, ["remote"])).toBe(60);
    expect(workModeScore(60, "remote", [])).toBe(60);
  });

  test("the adjustment stays inside 0–100", () => {
    expect(workModeScore(98, "remote", ["remote"])).toBe(100);
    expect(workModeScore(4, "onsite", ["remote"])).toBe(0);
  });

  test("a pass over equal model scores prefers the stated matching mode", async () => {
    const remote = { ...jobA, id: "remote", workplace: "remote" as const };
    const onsite = { ...jobA, id: "onsite", workplace: "onsite" as const };
    const unknown = { ...jobA, id: "unknown", workplace: null };

    const adjacent: Grade = {
      level: 12,
      logistics: 10,
      role_fit: 30,
      skills: 10,
    };

    const ai = messageClient({
      [replyKey(remote)]: replyFor(adjacent, []),
      [replyKey(onsite)]: replyFor(adjacent, []),
      [replyKey(unknown)]: replyFor(adjacent, []),
    });

    const scores = await scoreCards({
      ai,
      candidate,
      jobs: [remote, onsite, unknown],
      workModes: ["remote"],
    });

    expect(scores.get("remote")).toBe(67);
    expect(scores.get("onsite")).toBe(52);
    expect(scores.get("unknown")).toBe(62);
  });
});
