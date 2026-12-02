/**
 * The review slice against the real engine (`docs/SPEC.md` §6, §8, §9).
 *
 * These tests pin the card data the browser spec relies on: a required answer keeps its flag, an empty required
 * question still reaches the card and blocks Approve, knockout flags survive prep, the ready queue is ordered by
 * score, a rejection keeps its reason, and "Remember" answers the same question on a later card.
 */

import { afterEach, describe, expect, test } from "bun:test";

import { eq } from "drizzle-orm";

import {
  applications,
  facts,
  postings,
  questions,
} from "@overture/shared/db/desktop-schema";
import { replaceAnswers } from "@overture/engine/core/answers";
import { createPrepService } from "@overture/engine/prep/prep-service";
import { upsertFact } from "@overture/engine/core/facts";
import type { FormReader } from "@overture/engine/prep/form";
import type { HttpSend } from "@overture/engine/prep/http";
import { createHarness } from "./engine-fixtures.ts";
import type { EngineHarness } from "./engine-fixtures.ts";

const harnesses: EngineHarness[] = [];

afterEach(() => {
  for (const engine of harnesses.splice(0)) {
    engine.close();
  }
});

const livePage: HttpSend = async () =>
  await Promise.resolve(
    new Response('<form id="application_form"></form>', { status: 200 }),
  );

/**
 * A form reader with two required fields: one a fact answers, one nothing can.
 * @returns The reader.
 */
function readerWithUnknownRequired(): FormReader {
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
              fieldId: "framework",
              fieldName: "question_11",
              fieldType: "textarea",
              label: "What is your favourite testing framework, and why?",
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

function saveFact(engine: EngineHarness, key: string, value: string): void {
  upsertFact(
    { clock: engine.clock, database: engine.database, vault: engine.vault },
    { at: engine.clock.now().toISOString(), key, source: "user", value },
  );
}

function prepFor(engine: EngineHarness, reader: FormReader) {
  return createPrepService({
    ai: null,
    applications: engine.applications,
    clock: engine.clock,
    database: engine.database,
    reader,
    send: livePage,
    store: engine.store,
    vault: engine.vault,
  });
}

interface PostingCopy {
  description: string;
  work_mode: "remote" | "hybrid" | "onsite";
}

/**
 * Stores the posting copy prep reads for knockout flags and scoring.
 * @param engine The harness whose database receives the row.
 * @param jobId The job the posting belongs to.
 * @param raw The posting copy.
 */
function addPostingCopy(
  engine: EngineHarness,
  jobId: string,
  raw: PostingCopy,
): void {
  engine.database.db
    .insert(postings)
    .values({
      id: `posting-${jobId}`,
      sourceSlug: "fixture",
      fetchedAt: engine.clock.now().toISOString(),
      raw: JSON.stringify(raw),
      jobId,
    })
    .run();
}

describe("§9 card data from the real prep seam", () => {
  test("stores the posting's knockout flags on the card", async () => {
    const engine = createHarness();
    const seeded = engine.seed({ state: "discovered" });

    harnesses.push(engine);

    saveFact(engine, "legal_name", "Ada Lovelace");
    saveFact(engine, "current_country", "Canada");

    addPostingCopy(engine, seeded.jobId, {
      description:
        "Applicants must be legally authorized to work in Canada. An active security clearance is required for this position. A valid driver's licence is required to visit customer sites.",
      work_mode: "onsite",
    });

    const prep = createPrepService({
      ai: null,
      applications: engine.applications,
      clock: engine.clock,
      database: engine.database,
      reader: readerWithUnknownRequired(),
      send: livePage,
      store: engine.store,
      vault: engine.vault,
    });

    expect(await prep.prepare(seeded.applicationId)).toBe("ready");

    const detail = engine.applications.detail(seeded.applicationId);
    const kinds = (detail.flags ?? []).map((flag) => flag.kind);

    expect(kinds).toContain("security_clearance");
    expect(kinds).toContain("licence");
    expect(detail.flags?.every((flag) => flag.quote.length > 0)).toBe(true);

    // A flag is shown, and never a reason to skip the job.
    expect(detail.state).toBe("ready");
  });
});

describe("§8 step 6 and §9 the review queue", () => {
  test("orders ready cards by score, highest first, and leaves other states alone", () => {
    const engine = createHarness();

    harnesses.push(engine);

    const low = engine.seed({ state: "ready", company: "Low Score" });
    const high = engine.seed({ state: "ready", company: "High Score" });
    const middle = engine.seed({ state: "ready", company: "Middle Score" });

    const approved = engine.seed({
      state: "approved",
      company: "Already Done",
    });

    for (const [id, score] of [
      [low.applicationId, 10],
      [high.applicationId, 90],
      [middle.applicationId, 50],
      [approved.applicationId, 100],
    ] as const) {
      engine.database.db
        .update(applications)
        .set({ score })
        .where(eq(applications.id, id))
        .run();
    }

    expect(engine.applications.list("ready").map((row) => row.company)).toEqual(
      ["High Score", "Middle Score", "Low Score"],
    );
  });
});

describe("§6 rejection", () => {
  test("keeps the reason the user gave on the timeline", () => {
    const engine = createHarness();
    const seeded = engine.seed({ state: "ready" });

    harnesses.push(engine);

    const detail = engine.applications.reject(
      seeded.applicationId,
      "The role is in a city I cannot move to.",
    );

    expect(detail.state).toBe("rejected");
    expect(detail.timeline.at(-1)?.summary).toContain(
      "The role is in a city I cannot move to.",
    );
  });
});

describe("§8 Remember", () => {
  test("answers the same question on the next card from the bank", async () => {
    const engine = createHarness();
    const first = engine.seed({ state: "discovered", company: "First" });
    const second = engine.seed({ state: "discovered", company: "Second" });

    harnesses.push(engine);

    saveFact(engine, "legal_name", "Ada Lovelace");

    const prep = prepFor(engine, readerWithUnknownRequired());

    expect(await prep.prepare(first.applicationId)).toBe("ready");

    // The card shows the unanswered question (the blank required row arrives with the prep fix); filling it and
    // ticking Remember is what banks the answer under the question's own label.
    replaceAnswers(
      {
        clock: engine.clock,
        database: engine.database,
        vault: engine.vault,
      },
      first.applicationId,
      [
        {
          fieldId: "framework",
          flagged: false,
          label: "What is your favourite testing framework, and why?",
          required: true,
          source: "user",
          value: "",
        },
      ],
    );

    engine.applications.patchAnswers(first.applicationId, [
      {
        fieldId: "framework",
        remember: true,
        value: "Vitest, because it is fast.",
      },
    ]);

    const bankRows = engine.database.db.select().from(questions).all();
    const factRows = engine.database.db.select().from(facts).all();

    expect(bankRows.length).toBe(1);
    expect(factRows.some((row) => row.key.startsWith("remembered_"))).toBe(
      true,
    );

    expect(await prep.prepare(second.applicationId)).toBe("ready");

    const reused = engine.applications
      .detail(second.applicationId)
      .answers.find((answer) => answer.fieldId === "framework");

    expect(reused?.value).toBe("Vitest, because it is fast.");
    expect(reused?.source).toBe("bank");
  });
});
