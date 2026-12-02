import { describe, expect, test } from "bun:test";

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { z } from "zod";

import type { AiCallRequest, AiClient } from "@overture/engine/ai/client";
import { createFactSource } from "@overture/engine/prep/answer-plan";
import {
  createGreenhouseQuestionsReader,
  parseGreenhouseQuestions,
} from "@overture/engine/prep/form-read";
import { memoryPlanCache } from "@overture/engine/prep/plan-cache";
import { prepare } from "@overture/engine/prep/prepare";
import type {
  PreparedCard,
  PrepareInput,
  PrepJob,
} from "@overture/engine/prep/prepare";
import { memoryQuestionBank } from "@overture/engine/prep/question-bank";
import { extractResumeText } from "@overture/engine/prep/resume";
import type { HttpSend } from "@overture/engine/prep/http";

const root = join(import.meta.dir, "..", "..");

const job: PrepJob = {
  ats: "greenhouse",
  ...z
    .object({
      id: z.string(),
      tenant: z.string(),
      postingId: z.string(),
      applyUrl: z.string(),
      title: z.string(),
      company: z.string(),
      place: z.string(),
      countryCode: z.string(),
      currency: z.string(),
      workplace: z.enum(["remote", "onsite", "hybrid"]),
      description: z.string(),
    })
    .parse(
      JSON.parse(
        readFileSync(join(root, "fixtures/prep/greenhouse-job.json"), "utf8"),
      ),
    ),
};

const candidate = z
  .object({
    identity: z.object({ name: z.string(), email: z.string() }),
    facts: z.record(z.string(), z.string()),
    scopedFacts: z.record(z.string(), z.string()),
    employers: z.array(z.string()),
    targets: z.string(),
  })
  .parse(
    JSON.parse(
      readFileSync(join(root, "fixtures/prep/candidate.json"), "utf8"),
    ),
  );

const questionsSchema = z.object({
  questions: z.array(
    z.object({
      label: z.string(),
      required: z.boolean().optional(),
      fields: z.array(
        z.object({
          name: z.string(),
          type: z.string(),
          values: z.array(z.object({ label: z.string() })).optional(),
        }),
      ),
    }),
  ),
});

const questionsPayload = questionsSchema.parse(
  JSON.parse(
    readFileSync(join(root, "fixtures/prep/greenhouse-questions.json"), "utf8"),
  ),
);

const fields = parseGreenhouseQuestions(questionsPayload, "question");

async function fixtureResumeText(): Promise<string> {
  const read = await extractResumeText(
    new Uint8Array(
      await Bun.file(
        join(root, "fixtures/documents/prep-sample-resume.pdf"),
      ).arrayBuffer(),
    ),
  );

  if (read.kind !== "text") {
    throw new Error(`the fixture resume must be readable: ${read.detail}`);
  }

  return read.text;
}

function lineId(text: string, prefix: string): string {
  const line = text
    .split(/\r?\n/u)
    .map((part) => part.trim())
    .filter((part) => part !== "")
    .find((part) => part.startsWith(prefix));

  if (line === undefined) {
    throw new Error(`the fixture resume has no line starting with ${prefix}`);
  }

  const index = text
    .split(/\r?\n/u)
    .map((part) => part.trim())
    .filter((part) => part !== "")
    .indexOf(line);

  return `L${String(index + 1)}`;
}

interface FakeAi extends AiClient {
  mappingCalls: AiCallRequest[];
  scoreCalls: AiCallRequest[];
  writingCalls: AiCallRequest[];
}

const promptedQuestionSchema = z.object({
  id: z.string(),
  label: z.string(),
  options: z.union([z.string(), z.array(z.string())]),
});

/**
 * The ids the mapper listed in its prompt, so the fake answers every one of them.
 * @param user The mapper's user prompt.
 * @returns Every question id in prompt order.
 */
function promptedQuestionIds(user: string): string[] {
  return user
    .split("\n")
    .slice(1)
    .map((line) => promptedQuestionSchema.parse(JSON.parse(line)).id);
}

function fakeAi(resumeText: string): FakeAi {
  const mappingCalls: AiCallRequest[] = [];
  const scoreCalls: AiCallRequest[] = [];
  const writingCalls: AiCallRequest[] = [];

  const payments = lineId(resumeText, "Built a payments API");
  const led = lineId(resumeText, "Led a team of four");

  const writingReply = JSON.stringify({
    sentences: [
      {
        text: "I built a payments API in Go and Postgres that handled 4 million requests a day.",
        resume_line_ids: [payments],
      },
      {
        text: "I led a team of four engineers and mentored two junior developers.",
        resume_line_ids: [led],
      },
    ],
  });

  const scoreReply = JSON.stringify({
    blockers: [],
    level: 20,
    logistics: 10,
    reasons: [
      "The posting asks for Go and Postgres, which your last role used.",
      "The team and mentoring scope matches your last two years.",
    ],
    role_fit: 40,
    skills: 30,
  });

  return {
    mappingCalls,
    scoreCalls,
    writingCalls,
    message: async (request) => {
      const recorded = await Promise.resolve(request);

      // Scoring is the immediate path (§8 step 6): one call per card, answered in the same preparation.
      if (recorded.purpose === "prep_score") {
        scoreCalls.push(recorded);

        return {
          text: scoreReply,
          tokensIn: 10,
          tokensOut: 10,
          model: "claude-haiku-5-5",
        };
      }

      if (recorded.purpose === "prep_question") {
        mappingCalls.push(recorded);

        return {
          text: JSON.stringify(
            promptedQuestionIds(recorded.user).map((id) => ({
              id,
              kind: "unknown",
              fact_key: "",
            })),
          ),
          tokensIn: 10,
          tokensOut: 10,
          model: "claude-haiku-5-5",
        };
      }

      writingCalls.push(recorded);

      return {
        text: writingReply,
        tokensIn: 10,
        tokensOut: 10,
        model: "claude-haiku-5-5",
      };
    },
    batch: async () => await Promise.resolve({ id: null, status: "ended" }),
    batchResults: async () => await Promise.resolve([]),
    pauseState: () => ({ paused: false, reason: null }),
    resume: () => undefined,
  };
}

function http(): HttpSend {
  return async (address) => {
    const url = await Promise.resolve(address);

    if (url === job.applyUrl) {
      return new Response("<html><form id='application_form'></form></html>", {
        status: 200,
        headers: { "content-type": "text/html" },
      });
    }

    if (url.includes("boards-api.greenhouse.io")) {
      return Response.json(questionsPayload);
    }

    return new Response("not found", { status: 404 });
  };
}

async function input(
  overrides: Partial<PrepareInput> = {},
): Promise<PrepareInput> {
  const resumeText = await fixtureResumeText();

  return {
    job,
    facts: createFactSource({
      values: candidate.facts,
      scoped: new Map(Object.entries(candidate.scopedFacts)),
    }),
    bank: memoryQuestionBank(),
    planCache: memoryPlanCache(),
    reader: createGreenhouseQuestionsReader({ send: http() }),
    send: http(),
    ai: fakeAi(resumeText),
    currentYear: 2026,
    guesses: {
      age_18_plus: true,
      how_did_you_hear: true,
      preferred_name: true,
    },
    resumeText,
    template: null,
    voice: null,
    employers: candidate.employers,
    targets: candidate.targets,
    ...overrides,
  };
}

function answerOf(card: PreparedCard, id: string): string | null {
  const planned = card.fields.find((entry) => entry.field.fieldId === id);

  return planned?.value ?? null;
}

describe("§21 P4: a fixture Greenhouse job becomes a ready card", () => {
  test("the card is built with no invented answers", async () => {
    const prepared = await input();
    const card = await prepare(prepared);

    expect(card.outcome).toBe("ready");
    expect(card.formSignature).not.toBeNull();
    expect(card.fields.length).toBe(fields.length);

    // Facts answer the identity questions.
    expect(answerOf(card, "first_name")).toBe("Jordan");
    expect(answerOf(card, "last_name")).toBe("Avery");
    expect(answerOf(card, "email")).toBe("jordan.avery@example.test");
    expect(answerOf(card, "phone")).toBe("+1 555 0100");
    expect(answerOf(card, "question_location")).toBe("Ottawa");
    expect(answerOf(card, "question_linkedin")).toBe(
      "https://example.test/in/jordan-avery",
    );

    // The two work-status questions come from the country-scoped facts.
    expect(answerOf(card, "question_1")).toBe("Yes");
    expect(answerOf(card, "question_2")).toBe("No");

    // Three whitelisted guesses, each flagged.
    expect(answerOf(card, "question_3")).toBe("Yes");
    expect(answerOf(card, "question_4")).toBe("Jordan");
    expect(answerOf(card, "question_5")).toBe("Job board");

    const guesses = card.fields.filter((planned) => planned.source === "guess");

    expect(guesses.map((planned) => planned.field.fieldId).toSorted()).toEqual([
      "question_3",
      "question_4",
      "question_5",
    ]);
    expect(guesses.every((planned) => planned.flagged)).toBe(true);
  });

  test("never-guessed fields stay empty and the required ones keep Approve disabled", async () => {
    const card = await prepare(await input());

    expect(answerOf(card, "question_8")).toBeNull();
    expect(answerOf(card, "question_9")).toBeNull();
    expect(answerOf(card, "question_10")).toBeNull();
    expect(answerOf(card, "question_12")).toBeNull();

    const certification = card.fields.find(
      (planned) => planned.field.fieldId === "question_12",
    );

    expect(certification?.blocked).toBe("never_guessed");
    expect(certification?.flagged).toBe(true);

    // The unknown required question is still on the card, empty and highlighted.
    const unknown = card.fields.find(
      (planned) => planned.field.fieldId === "question_11",
    );

    expect(unknown?.value).toBeNull();
    expect(unknown?.flagged).toBe(true);
    expect(unknown?.blocked).toBe("unknown_required");
    expect(card.approvable).toBe(false);
  });

  test("knockout flags appear on the card and never close the job", async () => {
    const card = await prepare(await input());

    expect(card.outcome).toBe("ready");

    // The candidate's facts affirm authorization and say no sponsorship is needed, so citizenship stays quiet.
    expect(card.flags.map((flag) => flag.kind).toSorted()).toEqual([
      "licence",
      "relocation",
      "security_clearance",
    ]);

    for (const flag of card.flags) {
      expect(flag.quote.length).toBeGreaterThan(0);
    }
  });

  test("letters are written only for the two fields that ask for them", async () => {
    const prepared = await input();
    const card = await prepare(prepared);

    expect(card.documents.map((document) => document.kind).toSorted()).toEqual([
      "cover_letter",
      "why_us",
    ]);
    expect(
      card.documents.every((document) =>
        document.body.includes("payments API"),
      ),
    ).toBe(true);

    const cover = card.fields.find(
      (planned) => planned.field.fieldId === "question_7",
    );

    expect(cover?.source).toBe("writing");
    expect(cover?.value).toContain("payments API");

    const why = card.fields.find(
      (planned) => planned.field.fieldId === "question_6",
    );

    expect(why?.source).toBe("writing");
  });

  test("one mapping call for the new questions and one score call", async () => {
    const resumeText = await fixtureResumeText();
    const ai = fakeAi(resumeText);
    const prepared = await input({ ai });

    await prepare(prepared);

    expect(ai.mappingCalls.length).toBe(1);
    expect(ai.scoreCalls.length).toBe(1);
    expect(ai.writingCalls.length).toBe(2);

    const mapped = ai.mappingCalls.map((request) => request.user);

    // The known questions never reach the model.
    expect(mapped.join("\n")).not.toContain("First Name");
    expect(mapped.join("\n")).toContain("favourite testing framework");
  });

  test("the card carries a score", async () => {
    const card = await prepare(await input());

    expect(card.score).toBe(100);
    expect(card.deferred).toBe(false);
  });

  test("the user's own answers make the same card approvable", async () => {
    const prepared = await input();

    const card = await prepare({
      ...prepared,
      userAnswers: new Map([
        [
          "question_11",
          "Jest, because its failure output names the exact assertion.",
        ],
        ["question_12", "Yes"],
      ]),
    });

    const missing = card.fields
      .filter(
        (entry) =>
          entry.field.required &&
          entry.value === null &&
          entry.field.fieldType !== "file",
      )
      .map((entry) => entry.field.fieldId);

    expect(missing).toEqual([]);
    expect(card.approvable).toBe(true);
    expect(card.outcome).toBe("ready");
    expect(answerOf(card, "question_11")).toContain("Jest");
    expect(answerOf(card, "question_12")).toBe("Yes");

    const userAnswered = card.answers
      .filter((answer) => answer.source === "user")
      .map((answer) => answer.fieldId);

    expect(userAnswered.toSorted()).toEqual(["question_11", "question_12"]);
  });

  test("a remembered question is answered from the bank on the next prep", async () => {
    const bank = memoryQuestionBank();
    const prepared = await input({ bank });

    const first = await prepare(prepared);

    expect(answerOf(first, "question_11")).toBeNull();
    expect(
      bank.lookup("What is your favourite testing framework, and why?"),
    ).toEqual({
      kind: "unknown",
      factKey: null,
    });
  });
});

describe("§8: AI unavailable never guesses", () => {
  test("the card is built, deferred, and keeps every unknown field empty", async () => {
    const prepared = await input({ ai: null });
    const card = await prepare(prepared);

    expect(card.outcome).toBe("ready");
    expect(card.deferred).toBe(true);
    expect(card.score).toBeNull();
    expect(card.documents).toEqual([]);

    expect(answerOf(card, "first_name")).toBe("Jordan");
    expect(answerOf(card, "question_3")).toBe("Yes");
    expect(answerOf(card, "question_8")).toBeNull();
    expect(answerOf(card, "question_11")).toBeNull();
    expect(answerOf(card, "question_7")).toBeNull();
    expect(card.approvable).toBe(false);
  });
});

describe("§8 step 3: a candidate who needs sponsorship sees the flag", () => {
  test("the citizenship flag appears when the profile needs sponsorship", async () => {
    const prepared = await input();

    const card = await prepare({
      ...prepared,
      facts: createFactSource({
        values: candidate.facts,
        scoped: new Map([
          ["work_auth:CA", "Yes"],
          ["sponsorship_required:CA", "Yes"],
        ]),
      }),
    });

    expect(card.flags.map((flag) => flag.kind)).toContain("citizenship");
    expect(card.outcome).toBe("ready");
  });
});

describe("§8: deferred means a retry can make the card approvable", () => {
  test("a form the facts answer completely is ready without AI", async () => {
    const prepared = await input({
      ai: null,
      reader: {
        read: async () =>
          await Promise.resolve({
            kind: "questions" as const,
            plan: {
              readPath: "ats_http_reader" as const,
              fields: fields.slice(0, 3),
            },
          }),
      },
    });

    const card = await prepare(prepared);

    expect(card.outcome).toBe("ready");
    expect(card.approvable).toBe(true);
    expect(card.deferred).toBe(false);
    expect(card.score).toBeNull();
  });
});

describe("§8 step 1: a closed posting closes the application", () => {
  test("a 410 page closes the job before any AI work", async () => {
    const prepared = await input({
      send: async () =>
        await Promise.resolve(new Response("gone", { status: 410 })),
    });

    const card = await prepare(prepared);

    expect(card.outcome).toBe("closed");
    expect(card.timeline.join(" ")).toContain("closed");
  });
});
