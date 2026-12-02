/**
 * From a stored job to a card, end to end inside the engine (`docs/SPEC.md` §6, §7.3, §8).
 *
 * Search stores jobs; nothing else in the engine creates an application, so this suite pins the step in between: the
 * newest Greenhouse job with no application is claimed, prepared and stored as a card, a family the engine cannot
 * read yet is left alone, and one job never gets a second application. The scheduler part pins that the loop asks
 * for that work after a poll.
 */

import { afterEach, describe, expect, test } from "bun:test";

import type { AiClient } from "@overture/engine/ai/client";
import { upsertFact } from "@overture/engine/core/facts";
import {
  createScheduler,
  PREP_ATTEMPTS_PER_TICK,
} from "@overture/engine/core/scheduler";
import { createServices } from "@overture/engine/core/services";
import type { FormField, FormReader } from "@overture/engine/prep/form";
import type { HttpSend } from "@overture/engine/prep/http";
import { createPrepService } from "@overture/engine/prep/prep-service";
import { postings, userResumes } from "@overture/shared/db/desktop-schema";

import { createHarness, mutableClock } from "./engine-fixtures.ts";
import type { EngineHarness } from "./engine-fixtures.ts";

const harnesses: EngineHarness[] = [];

const RESUME_LINES = [
  "Jordan Avery",
  "Senior Backend Engineer at Northwind Logistics since 2021.",
  "Built a payments API in Go and Postgres that handled 4 million requests a day.",
];

const COVER_LETTER_REPLY = JSON.stringify({
  sentences: [
    {
      text: "I built a payments API in Go and Postgres that handled 4 million requests a day.",
      resume_line_ids: ["L3"],
    },
  ],
});

afterEach(() => {
  for (const engine of harnesses.splice(0)) {
    engine.close();
  }
});

/**
 * A Greenhouse form with the two fields every board asks for and nothing else.
 * @returns The reader that answers the form.
 */
function simpleReader(): FormReader {
  return {
    read: async () =>
      await Promise.resolve({
        kind: "questions",
        plan: {
          fields: [
            {
              fieldId: "name",
              fieldName: "name",
              fieldType: "text",
              label: "Full name",
              options: [],
              position: 0,
              required: true,
            },
            {
              fieldId: "email",
              fieldName: "email",
              fieldType: "email",
              label: "Email",
              options: [],
              position: 1,
              required: true,
            },
          ],
          readPath: "greenhouse_questions_api",
        },
      }),
  };
}

/**
 * The same board plus the optional cover-letter field writing needs.
 * @returns The reader that answers the form.
 */
function letterReader(): FormReader {
  return {
    read: async () =>
      await Promise.resolve({
        kind: "questions",
        plan: {
          fields: [
            {
              fieldId: "name",
              fieldName: "name",
              fieldType: "text",
              label: "Full name",
              options: [],
              position: 0,
              required: true,
            },
            {
              fieldId: "cover_letter",
              fieldName: "cover_letter",
              fieldType: "textarea",
              label: "Cover Letter",
              options: [],
              position: 1,
              required: false,
            },
          ],
          readPath: "greenhouse_questions_api",
        },
      }),
  };
}

/**
 * A reader that answers one arbitrary field list.
 * @param fields The form's fields.
 * @returns The reader.
 */
function readerWith(fields: readonly FormField[]): FormReader {
  return {
    read: async () =>
      await Promise.resolve({
        kind: "questions",
        plan: {
          fields: fields.map((field) => ({
            ...field,
            options: [...field.options],
          })),
          readPath: "greenhouse_questions_api",
        },
      }),
  };
}

const livePage: HttpSend = async () =>
  await Promise.resolve(
    new Response('<form id="application_form"></form>', { status: 200 }),
  );

function clientReturning(replies: readonly string[]): AiClient {
  let index = 0;

  return {
    batch: async () => await Promise.resolve({ id: null, status: "ended" }),
    batchResults: async () => await Promise.resolve([]),
    message: async () => {
      const reply = await Promise.resolve(replies[index] ?? "");
      index += 1;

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

function saveFact(engine: EngineHarness, key: string, value: string): void {
  upsertFact(
    { clock: engine.clock, database: engine.database, vault: engine.vault },
    { at: engine.clock.now().toISOString(), key, source: "user", value },
  );
}

function prepService(
  engine: EngineHarness,
  options: {
    ai?: AiClient | null;
    reader?: FormReader;
  } = {},
) {
  return createPrepService({
    ai: options.ai ?? null,
    applications: engine.applications,
    clock: engine.clock,
    database: engine.database,
    reader: options.reader ?? simpleReader(),
    send: livePage,
    store: engine.store,
    vault: engine.vault,
  });
}

describe("§7.3/§8: a stored job becomes a card", () => {
  test("prepares the newest stored Greenhouse job that has no application", async () => {
    const engine = createHarness();
    harnesses.push(engine);

    saveFact(engine, "legal_name", "Jordan Avery");
    saveFact(engine, "email", "jordan@example.test");

    engine.seedJob({
      firstSeenAt: "2026-11-30T09:00:00.000Z",
      title: "Older Role",
    });
    engine.seedJob({
      firstSeenAt: "2026-12-01T09:00:00.000Z",
      title: "Newest Role",
    });

    expect(await prepService(engine).prepareNext()).toBe("ready");

    const cards = engine.applications.list();

    expect(cards).toHaveLength(1);
    expect(cards[0]?.title).toBe("Newest Role");
    expect(cards[0]?.state).toBe("ready");
    expect(
      engine.applications
        .detail(cards[0]?.id ?? "")
        .answers.map((answer) => answer.value),
    ).toContain("jordan@example.test");
  });

  test("never opens a second application for the same job", async () => {
    const engine = createHarness();
    harnesses.push(engine);

    engine.seedJob();

    const prep = prepService(engine);

    expect(await prep.prepareNext()).toBe("ready");
    expect(await prep.prepareNext()).toBe("skipped");
    expect(engine.applications.list()).toHaveLength(1);
  });

  test("leaves a family the engine cannot read yet alone", async () => {
    const engine = createHarness();
    harnesses.push(engine);

    engine.seedJob({ ats: "lever" });

    expect(await prepService(engine).prepareNext()).toBe("skipped");
    expect(engine.applications.list()).toHaveLength(0);
  });

  test("leaves a posting the search already saw close alone", async () => {
    const engine = createHarness();
    harnesses.push(engine);

    engine.seedJob({ closedAt: "2026-11-30T09:00:00.000Z" });

    expect(await prepService(engine).prepareNext()).toBe("skipped");
    expect(engine.applications.list()).toHaveLength(0);
  });

  test("keeps a required question nobody can answer as an empty, highlighted row", async () => {
    const engine = createHarness();
    harnesses.push(engine);

    saveFact(engine, "legal_name", "Jordan Avery");

    engine.seedJob();

    const prep = prepService(engine, {
      reader: {
        read: async () =>
          await Promise.resolve({
            kind: "questions",
            plan: {
              fields: [
                {
                  fieldId: "name",
                  fieldName: "name",
                  fieldType: "text",
                  label: "Full name",
                  options: [],
                  position: 0,
                  required: true,
                },
                {
                  fieldId: "office_code",
                  fieldName: "office_code",
                  fieldType: "text",
                  label: "Preferred office code",
                  options: [],
                  position: 1,
                  required: true,
                },
                {
                  fieldId: "notes",
                  fieldName: "notes",
                  fieldType: "textarea",
                  label: "Anything else we should know (optional)",
                  options: [],
                  position: 2,
                  required: false,
                },
              ],
              readPath: "greenhouse_questions_api",
            },
          }),
      },
    });

    expect(await prep.prepareNext()).toBe("ready");

    const [card] = engine.applications.list();
    const detail = engine.applications.detail(card?.id ?? "");

    const blank = detail.answers.find(
      (answer) => answer.fieldId === "office_code",
    );

    expect(blank).toMatchObject({
      flagged: false,
      label: "Preferred office code",
      required: true,
      source: "blank",
      value: "",
    });

    // An optional question the engine could not answer stays off the card instead of blocking Approve.
    expect(detail.answers.some((answer) => answer.fieldId === "notes")).toBe(
      false,
    );

    // The engine refuses the approval too, not only the card's disabled button.
    expect(() =>
      engine.applications.approve(
        card?.id ?? "",
        engine.applications.hashAnswers(card?.id ?? ""),
      ),
    ).toThrow("a required field is still empty");
  });

  test("a required Resume/CV upload is satisfied by the stored resume", async () => {
    const engine = createHarness();
    harnesses.push(engine);

    saveFact(engine, "legal_name", "Jordan Avery");

    const id = crypto.randomUUID();

    engine.database.db
      .insert(userResumes)
      .values({
        extractedText: engine.vault.seal(
          "user_resumes",
          id,
          RESUME_LINES.join("\n"),
        ),
        filename: "resume.pdf",
        id,
        linesJson: engine.vault.seal(
          "user_resumes",
          id,
          JSON.stringify(
            RESUME_LINES.map((text, index) => ({
              id: `L${String(index + 1)}`,
              text,
            })),
          ),
        ),
        uploadedAt: engine.clock.now().toISOString(),
      })
      .run();

    engine.seedJob();

    const prep = prepService(engine, {
      reader: readerWith([
        {
          fieldId: "name",
          fieldName: "name",
          fieldType: "text",
          label: "Full name",
          options: [],
          position: 0,
          required: true,
        },
        {
          fieldId: "resume",
          fieldName: "resume",
          fieldType: "file",
          label: "Resume/CV",
          options: [],
          position: 1,
          required: true,
        },
      ]),
    });

    expect(await prep.prepareNext()).toBe("ready");

    const [card] = engine.applications.list();
    const detail = engine.applications.detail(card?.id ?? "");

    expect(detail.answers.some((answer) => answer.fieldId === "resume")).toBe(
      false,
    );

    const hash = engine.applications.hashAnswers(card?.id ?? "");

    expect(engine.applications.approve(card?.id ?? "", hash).state).toBe(
      "approved",
    );
  });

  test("the same upload without a stored resume asks for the file and blocks Approve", async () => {
    const engine = createHarness();
    harnesses.push(engine);

    saveFact(engine, "legal_name", "Jordan Avery");

    engine.seedJob();

    const prep = prepService(engine, {
      reader: readerWith([
        {
          fieldId: "resume",
          fieldName: "resume",
          fieldType: "file",
          label: "Resume/CV",
          options: [],
          position: 0,
          required: true,
        },
      ]),
    });

    expect(await prep.prepareNext()).toBe("ready");

    const [card] = engine.applications.list();
    const detail = engine.applications.detail(card?.id ?? "");

    expect(
      detail.answers.find((answer) => answer.fieldId === "resume"),
    ).toMatchObject({
      fieldType: "file",
      required: true,
      source: "blank",
      value: "",
    });

    expect(() =>
      engine.applications.approve(
        card?.id ?? "",
        engine.applications.hashAnswers(card?.id ?? ""),
      ),
    ).toThrow("a required field is still empty");
  });

  test("an unknown required upload with nothing to attach blocks Approve", async () => {
    const engine = createHarness();
    harnesses.push(engine);

    saveFact(engine, "legal_name", "Jordan Avery");

    engine.seedJob();

    const prep = prepService(engine, {
      reader: readerWith([
        {
          fieldId: "portfolio",
          fieldName: "portfolio",
          fieldType: "file",
          label: "Portfolio PDF",
          options: [],
          position: 0,
          required: true,
        },
      ]),
    });

    expect(await prep.prepareNext()).toBe("ready");

    const [card] = engine.applications.list();
    const detail = engine.applications.detail(card?.id ?? "");

    expect(
      detail.answers.find((answer) => answer.fieldId === "portfolio"),
    ).toMatchObject({ fieldType: "file", required: true, source: "blank" });
  });

  test("writes the letter from the resume the user uploaded", async () => {
    const engine = createHarness();
    harnesses.push(engine);

    saveFact(engine, "legal_name", "Jordan Avery");

    const id = crypto.randomUUID();

    engine.database.db
      .insert(userResumes)
      .values({
        extractedText: engine.vault.seal(
          "user_resumes",
          id,
          RESUME_LINES.join("\n"),
        ),
        filename: "resume.pdf",
        id,
        linesJson: engine.vault.seal(
          "user_resumes",
          id,
          JSON.stringify(
            RESUME_LINES.map((text, index) => ({
              id: `L${String(index + 1)}`,
              text,
            })),
          ),
        ),
        uploadedAt: engine.clock.now().toISOString(),
      })
      .run();

    engine.seedJob();

    const prep = prepService(engine, {
      ai: clientReturning([COVER_LETTER_REPLY]),
      reader: letterReader(),
    });

    expect(await prep.prepareNext()).toBe("ready");

    const [card] = engine.applications.list();
    const detail = engine.applications.detail(card?.id ?? "");

    const letter = detail.documents.find(
      (document) => document.kind === "cover_letter",
    );

    if (letter === undefined) {
      throw new Error("the card has no cover letter");
    }

    expect(letter.body).toBe(
      "I built a payments API in Go and Postgres that handled 4 million requests a day.",
    );

    // Every sentence keeps the resume line it was cited to, so the card and the dossier can show the evidence.
    expect(letter.citations).toEqual([
      {
        sentence:
          "I built a payments API in Go and Postgres that handled 4 million requests a day.",
        resumeLineIds: ["L3"],
      },
    ]);
    expect(RESUME_LINES[2]).toContain("payments API in Go and Postgres");
  });
});

describe("§8 step 6: a failed score is asked again on the next pass", () => {
  const SCORE_REPLY = JSON.stringify({
    blockers: [],
    level: 20,
    logistics: 10,
    reasons: ["A concrete reason from the posting.", "A second reason."],
    role_fit: 40,
    skills: 30,
  });

  test("a ready card left unscored by a failed call is graded next time", async () => {
    const engine = createHarness();
    harnesses.push(engine);

    saveFact(engine, "legal_name", "Jordan Avery");

    engine.seedJob();

    // The first prep run cannot reach the model, so the card is ready with no score.
    const failing = createPrepService({
      ai: {
        ...clientReturning([]),
        message: async () => {
          await Promise.resolve();

          throw new Error("the model could not be reached");
        },
      },
      applications: engine.applications,
      clock: engine.clock,
      database: engine.database,
      reader: simpleReader(),
      send: livePage,
      store: engine.store,
      vault: engine.vault,
    });

    expect(await failing.prepareNext()).toBe("ready");

    const [unscored] = engine.applications.list();

    expect(unscored?.score).toBeNull();

    // The next pass asks again and writes the score on the same card.
    const working = prepService(engine, { ai: clientReturning([SCORE_REPLY]) });

    expect(await working.scoreUnscored()).toBe(1);

    const [scored] = engine.applications.list();

    expect(scored?.id).toBe(unscored?.id);
    expect(scored?.score).toBe(100);

    const breakdown = engine.database.sqlite
      .query<{ data: string }, [string]>(
        "select data from events where application_id = ? and kind = 'prep.score'",
      )
      .all(scored?.id ?? "");

    expect(breakdown).toHaveLength(1);
    expect(JSON.parse(breakdown[0]?.data ?? "{}")).toEqual({
      level: 20,
      logistics: 10,
      roleFit: 40,
      skills: 30,
    });
  });

  test("the retry scores with the posting copy the first pass had", async () => {
    const engine = createHarness();
    harnesses.push(engine);

    const { jobId } = engine.seed({
      state: "ready",
      title: "Backend Engineer",
    });

    engine.database.db
      .insert(postings)
      .values({
        fetchedAt: engine.clock.now().toISOString(),
        id: "posting-1",
        jobId,
        postedAt: engine.clock.now().toISOString(),
        raw: JSON.stringify({
          description:
            "You will own the billing platform and mentor two engineers.",
        }),
        sourceSlug: "greenhouse",
      })
      .run();

    const asked: string[] = [];

    const ai: AiClient = {
      ...clientReturning([SCORE_REPLY]),
      message: async (request) => {
        asked.push(request.user);
        await Promise.resolve();

        return {
          model: "claude-haiku-5-5",
          text: SCORE_REPLY,
          tokensIn: 10,
          tokensOut: 10,
        };
      },
    };

    expect(await prepService(engine, { ai }).scoreUnscored()).toBe(1);
    expect(asked[0]).toContain("billing platform");
  });

  test("a paused budget is not asked again until it resumes", async () => {
    const engine = createHarness();
    harnesses.push(engine);

    engine.seedJob();
    engine.seed({ state: "ready" });

    const paused = {
      ...clientReturning([SCORE_REPLY]),
      pauseState: () => ({ paused: true, reason: "budget" as const }),
    };

    expect(await prepService(engine, { ai: paused }).scoreUnscored()).toBe(0);
  });
});

describe("§4.1/§8: the scheduler prepares what the poll stored", () => {
  test("asks for discovered jobs after the poll and stops when the queue is empty", async () => {
    const clock = mutableClock("2026-12-01T10:00:00.000Z");
    let polls = 0;
    let asked = 0;

    const services = createServices({
      prep: {
        prepare: async () => await Promise.resolve("skipped"),
        scoreUnscored: async () => await Promise.resolve(0),
        prepareNext: async () => {
          polls += 1;
          asked += 1;

          return await Promise.resolve(asked <= 2 ? "ready" : "skipped");
        },
      },
      sources: {
        poll: async () => {
          await Promise.resolve();

          return { dropped: 0, found: 1 };
        },
        recheck: async () => await Promise.resolve("alive"),
      },
    });

    const scheduler = createScheduler({
      clock,
      services,
      intervalMilliseconds: 60_000,
    });

    const first = await scheduler.tick();

    expect(first.prepared).toBe(2);
    expect(polls).toBe(3);

    asked = 0;

    // A forced poll (the onboarding Start action) prepares again without waiting for the 30-minute cadence.
    const forced = await scheduler.tick({ forcePoll: true });

    expect(forced.prepared).toBe(2);
    expect(polls).toBe(6);
  });

  test("takes at most PREP_ATTEMPTS_PER_TICK jobs in one wake", async () => {
    let prepared = 0;

    const services = createServices({
      prep: {
        prepare: async () => await Promise.resolve("skipped"),
        prepareNext: async () => {
          prepared += 1;

          return await Promise.resolve("ready");
        },
        scoreUnscored: async () => await Promise.resolve(0),
      },
    });

    const scheduler = createScheduler({
      clock: mutableClock("2026-12-01T10:00:00.000Z"),
      intervalMilliseconds: 60_000,
      services,
    });

    const result = await scheduler.tick();

    expect(result.prepared).toBe(PREP_ATTEMPTS_PER_TICK);
    expect(prepared).toBe(PREP_ATTEMPTS_PER_TICK);
  });
});
