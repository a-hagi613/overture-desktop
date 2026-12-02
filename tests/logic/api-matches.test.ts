/**
 * The Matches list route (`docs/SPEC.md` §9, issue #203).
 *
 * The list joins discovered jobs with the card prepared for them, so these tests seed both through the real
 * fixtures: a job with no application, cards in every review state, postings with a work mode and a posted date,
 * and one 500-job dataset for the payload and statement ceilings. Sort, filter and cursor edge cases are covered
 * on their own so a paging bug cannot hide behind a happy path.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";

import { MatchesResponseSchema } from "@overture/shared/api";
import {
  applications,
  events,
  postings,
} from "@overture/shared/db/desktop-schema";

import { matchesOf } from "../../engine/src/api/matches.ts";
import { startEngineServer } from "../../engine/src/api/server.ts";
import type { EngineServerHandle } from "../../engine/src/api/server.ts";
import { createHarness } from "./engine-fixtures.ts";
import type { EngineHarness, SeededJob } from "./engine-fixtures.ts";

const TOKEN = "matches-token-0123456789-abcdefghijklmnopqrstuvwxyz";
const NOW = "2026-12-03T18:00:00.000Z";

const servers: EngineServerHandle[] = [];
const harnesses: EngineHarness[] = [];

function harness(): EngineHarness {
  const created = createHarness({ now: NOW });

  harnesses.push(created);

  return created;
}

function serverFor(engine: EngineHarness): EngineServerHandle {
  const server = startEngineServer({
    applications: engine.applications,
    bus: engine.bus,
    clock: engine.clock,
    database: engine.database,
    health: engine.health,
    logger: engine.logger,
    security: { allowedOrigins: [], token: TOKEN },
    store: engine.store,
    vault: engine.vault,
    version: "0.1.0",
  });

  servers.push(server);

  return server;
}

async function fetchMatches(
  engine: EngineHarness,
  query = "",
): Promise<{ status: number; body: unknown }> {
  const server = serverFor(engine);

  const response = await fetch(`${server.url}/api/v1/matches${query}`, {
    headers: { authorization: `Bearer ${TOKEN}` },
  });

  return { body: await response.json(), status: response.status };
}

async function matches(
  engine: EngineHarness,
  query = "",
): Promise<ReturnType<typeof MatchesResponseSchema.parse>> {
  const { body, status } = await fetchMatches(engine, query);

  expect(status).toBe(200);

  return MatchesResponseSchema.parse(body);
}

/** Stores one posting copy for a job, the newest of which the list reads.
 * @param engine The test harness.
 * @param jobId The job the copy belongs to.
 * @param options The copy's id, dates and stated work mode.
 */
function post(
  engine: EngineHarness,
  jobId: string,
  options: {
    id?: string;
    postedAt?: string | null;
    workMode?: string | null;
    fetchedAt?: string;
  } = {},
): void {
  engine.database.db
    .insert(postings)
    .values({
      fetchedAt: options.fetchedAt ?? "2026-11-20T00:00:00.000Z",
      id: options.id ?? `posting_${jobId}`,
      jobId,
      postedAt: options.postedAt ?? "2026-11-20T00:00:00.000Z",
      raw: JSON.stringify({ work_mode: options.workMode ?? "remote" }),
      sourceSlug: "fixture",
    })
    .run();
}

function scored(
  engine: EngineHarness,
  applicationId: string,
  score: number,
): void {
  engine.database.db
    .update(applications)
    .set({ score })
    .where(eq(applications.id, applicationId))
    .run();
}

function seedJob(
  engine: EngineHarness,
  options: Parameters<EngineHarness["seedJob"]>[0] = {},
): SeededJob {
  return engine.seedJob(options);
}

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(async (server) => await server.stop()),
  );

  for (const engine of harnesses.splice(0)) {
    engine.close();
  }
});

describe("GET /api/v1/matches", () => {
  test("an empty database answers an empty first screen, not an error", async () => {
    const body = await matches(harness());

    expect(body).toEqual({
      items: [],
      nextCursor: null,
      sort: "score",
      total: 0,
    });
  });

  test("a row carries the job, the posting, the card, the family and the score's band", async () => {
    const engine = harness();

    const card = engine.seed({
      ats: "lever",
      company: "Example Logistics",
      place: "Remote",
      state: "ready",
      stateChangedAt: "2026-12-02T10:00:00.000Z",
      title: "Backend engineer",
    });

    const discovered = seedJob(engine, { company: "Example Foundry" });

    post(engine, card.jobId, {
      postedAt: "2026-11-28T09:30:00.000Z",
      workMode: "hybrid",
    });

    scored(engine, card.applicationId, 88);

    const body = await matches(engine);
    const [row] = body.items;

    expect(body.total).toBe(2);
    expect(body.items[1]?.id).toBe(discovered.jobId);
    expect(row?.applicationId).toBe(card.applicationId);
    expect(row?.company).toBe("Example Logistics");
    expect(row?.title).toBe("Backend engineer");
    expect(row?.location).toBe("Remote");
    expect(row?.workMode).toBe("hybrid");
    expect(row?.postedAt).toBe("2026-11-28T09:30:00.000Z");
    expect(row?.ats).toBe("lever");
    expect(row?.family).toBe("bundle_a");
    expect(row?.score).toBe(88);
    expect(row?.band).toBe("strong");
    expect(row?.state).toBe("ready");
    expect(row?.stateChangedAt).toBe("2026-12-02T10:00:00.000Z");
    expect(row?.breakdown).toBeNull();
  });

  test("shows the newest stored sub-scores behind a card's total", async () => {
    const engine = harness();
    const card = engine.seed({ company: "Example Systems", state: "ready" });

    scored(engine, card.applicationId, 92);

    engine.database.db
      .insert(events)
      .values({
        applicationId: card.applicationId,
        at: "2026-11-30T09:00:00.000Z",
        data: JSON.stringify({
          level: 12,
          logistics: 5,
          roleFit: 30,
          skills: 20,
        }),
        kind: "prep.score",
      })
      .run();
    engine.database.db
      .insert(events)
      .values({
        applicationId: card.applicationId,
        at: "2026-12-02T09:00:00.000Z",
        data: JSON.stringify({
          level: 20,
          logistics: 10,
          roleFit: 40,
          skills: 30,
        }),
        kind: "prep.score",
      })
      .run();

    const body = await matches(engine);

    expect(body.items[0]?.breakdown).toEqual({
      level: 20,
      logistics: 10,
      roleFit: 40,
      skills: 30,
    });
  });

  test("a discovered job says so, and a card without a score keeps a null band after the scored rows", async () => {
    const engine = harness();
    const discovered = seedJob(engine, { company: "Example Foundry" });

    const unscored = engine.seed({
      company: "Example Bank",
      state: "needs_you",
    });

    const best = engine.seed({ company: "Example Cloud", state: "ready" });

    scored(engine, best.applicationId, 91);

    const body = await matches(engine);

    expect(body.items.map((row) => row.id)).toEqual([
      best.jobId,
      discovered.jobId,
      unscored.jobId,
    ]);
    expect(body.items[1]?.state).toBe("discovered");
    expect(body.items[1]?.applicationId).toBeNull();
    expect(body.items[2]?.state).toBe("needs_you");
    expect(body.items[2]?.score).toBeNull();
    expect(body.items[2]?.band).toBeNull();
  });

  test("reads the newest posting copy for the posted date and the work mode", async () => {
    const engine = harness();
    const job = seedJob(engine);

    post(engine, job.jobId, {
      fetchedAt: "2026-11-10T00:00:00.000Z",
      id: "posting_old",
      postedAt: "2026-11-05T00:00:00.000Z",
      workMode: "onsite",
    });
    post(engine, job.jobId, {
      fetchedAt: "2026-11-25T00:00:00.000Z",
      id: "posting_new",
      postedAt: "2026-11-24T00:00:00.000Z",
      workMode: "remote",
    });

    const body = await matches(engine);

    expect(body.items[0]?.postedAt).toBe("2026-11-24T00:00:00.000Z");
    expect(body.items[0]?.workMode).toBe("remote");
  });

  test("sorts by score, newest posting or employer name on the server", async () => {
    const engine = harness();
    const alpha = seedJob(engine, { company: "Alpha Studio" });
    const bravo = seedJob(engine, { company: "Bravo Clinic" });
    const charlie = seedJob(engine, { company: "Charlie Works" });

    const cards = [
      engine.seed({ company: "Alpha Studio", state: "ready" }),
      engine.seed({ company: "Bravo Clinic", state: "ready" }),
      engine.seed({ company: "Charlie Works", state: "ready" }),
    ];

    scored(engine, cards[0]?.applicationId ?? "", 55);
    scored(engine, cards[1]?.applicationId ?? "", 84);
    scored(engine, cards[2]?.applicationId ?? "", 70);

    post(engine, alpha.jobId, {
      id: "p_alpha",
      postedAt: "2026-11-01T00:00:00.000Z",
    });
    post(engine, bravo.jobId, {
      id: "p_bravo",
      postedAt: "2026-11-30T00:00:00.000Z",
    });
    post(engine, charlie.jobId, {
      id: "p_charlie",
      postedAt: "2026-11-15T00:00:00.000Z",
    });

    const byScore = await matches(engine, "?sort=score");
    const byPosted = await matches(engine, "?sort=posted");
    const byCompany = await matches(engine, "?sort=company");

    expect(byScore.items.map((row) => row.company)).toEqual([
      "Bravo Clinic",
      "Charlie Works",
      "Alpha Studio",
      "Alpha Studio",
      "Bravo Clinic",
      "Charlie Works",
    ]);
    expect(byPosted.items.map((row) => row.company)).toEqual([
      "Bravo Clinic",
      "Charlie Works",
      "Alpha Studio",
      "Alpha Studio",
      "Bravo Clinic",
      "Charlie Works",
    ]);
    expect(byCompany.items.map((row) => row.company)).toEqual([
      "Alpha Studio",
      "Alpha Studio",
      "Bravo Clinic",
      "Bravo Clinic",
      "Charlie Works",
      "Charlie Works",
    ]);
  });

  test("filters by family, work mode, minimum score and state", async () => {
    const engine = harness();
    const lever = seedJob(engine, { ats: "lever", company: "Lever Employer" });

    const greenhouse = seedJob(engine, {
      ats: "greenhouse",
      company: "Greenhouse Employer",
    });

    const workday = seedJob(engine, {
      ats: "workday",
      company: "Workday Employer",
    });

    const leverCard = engine.seed({
      ats: "lever",
      company: "Lever Employer",
      state: "ready",
    });

    const greenhouseCard = engine.seed({
      ats: "greenhouse",
      company: "Greenhouse Employer",
      state: "needs_you",
    });

    scored(engine, leverCard.applicationId, 81);
    scored(engine, greenhouseCard.applicationId, 64);
    post(engine, lever.jobId, { id: "p_lever", workMode: "remote" });
    post(engine, greenhouse.jobId, {
      id: "p_greenhouse",
      workMode: "onsite",
    });
    post(engine, workday.jobId, { id: "p_workday", workMode: "remote" });

    const bundleA = await matches(engine, "?family=bundle_a");
    const remote = await matches(engine, "?workMode=remote");
    const strong = await matches(engine, "?minScore=70");
    const ready = await matches(engine, "?state=ready");
    const discovered = await matches(engine, "?state=discovered");
    const accounts = await matches(engine, "?family=accounts");

    expect(bundleA.items.every((row) => row.family === "bundle_a")).toBe(true);
    expect(bundleA.total).toBe(2);
    expect(remote.items.map((row) => row.company)).toContain("Lever Employer");
    expect(remote.items.map((row) => row.company)).toContain(
      "Workday Employer",
    );
    expect(strong.items.map((row) => row.company)).toEqual(["Lever Employer"]);
    expect(ready.items.map((row) => row.company)).toEqual(["Lever Employer"]);
    expect(discovered.total).toBe(3);
    expect(accounts.items.map((row) => row.company)).toEqual([
      "Workday Employer",
    ]);
  });

  test("pages with a cursor without repeating, skipping or miscounting", async () => {
    const engine = harness();
    const employers = ["Alpha", "Bravo", "Charlie", "Delta", "Echo"];
    const expected: string[] = [];

    for (const [index, employer] of employers.entries()) {
      const card = engine.seed({
        company: `Example ${employer}`,
        state: "ready",
        stateChangedAt: `2026-11-${String(10 + index).padStart(2, "0")}T00:00:00.000Z`,
      });

      scored(engine, card.applicationId, 90 - index * 5);
      expected.push(card.jobId);
    }

    const first = await matches(engine, "?limit=2");

    const second = await matches(
      engine,
      `?limit=2&cursor=${encodeURIComponent(first.nextCursor ?? "")}`,
    );

    const third = await matches(
      engine,
      `?limit=2&cursor=${encodeURIComponent(second.nextCursor ?? "")}`,
    );

    expect(first.items).toHaveLength(2);
    expect(second.items).toHaveLength(2);
    expect(third.items).toHaveLength(1);
    expect(first.total).toBe(5);
    expect(third.nextCursor).toBeNull();

    const ids = [...first.items, ...second.items, ...third.items].map(
      (row) => row.id,
    );

    expect(new Set(ids).size).toBe(5);
    expect(ids).toEqual(expected);
  });

  test("refuses a broken query instead of guessing", async () => {
    const engine = harness();

    const queries = [
      "?sort=banana",
      "?minScore=101",
      "?minScore=abc",
      "?limit=0",
      "?limit=101",
      "?state=bogus",
      "?family=bogus",
      "?workMode=bogus",
      "?cursor=not-a-cursor",
    ];

    const answers = await Promise.all(
      queries.map(async (query) => ({
        query,
        status: (await fetchMatches(engine, query)).status,
      })),
    );

    for (const answer of answers) {
      expect(answer.status, answer.query).toBe(400);
    }
  });

  test("refuses a cursor from another sort, so a page cannot skip unseen rows", async () => {
    const engine = harness();
    const one = engine.seed({ company: "Example One", state: "ready" });
    const two = engine.seed({ company: "Example Two", state: "ready" });

    scored(engine, one.applicationId, 90);
    scored(engine, two.applicationId, 80);

    const first = await matches(engine, "?limit=1");
    const cursor = encodeURIComponent(first.nextCursor ?? "");

    const mismatched = await fetchMatches(
      engine,
      `?limit=1&sort=company&cursor=${cursor}`,
    );

    expect(first.nextCursor).not.toBeNull();
    expect(mismatched.status).toBe(400);
  });

  test("keeps a 500-job page inside its payload and statement ceilings", () => {
    const engine = harness();

    for (let index = 0; index < 500; index += 1) {
      const job = seedJob(engine, {
        ats: index % 2 === 0 ? "greenhouse" : "lever",
        company: `Example Company ${String(index)}`,
        place: index % 4 === 0 ? null : "Remote",
        title: index % 3 === 0 ? "Backend engineer" : "Platform engineer",
      });

      post(engine, job.jobId, {
        id: `posting_${String(index)}`,
        postedAt: new Date(
          Date.UTC(2026, 10, 1) + index * 60_000,
        ).toISOString(),
        workMode: index % 3 === 0 ? "onsite" : "remote",
      });

      if (index < 100) {
        const card = engine.seed({
          ats: index % 2 === 0 ? "greenhouse" : "lever",
          company: `Card Company ${String(index)}`,
          state: "ready",
        });

        scored(engine, card.applicationId, 50 + (index % 50));
      }
    }

    let statements = 0;

    const original = engine.database.sqlite.prepare.bind(
      engine.database.sqlite,
    );

    engine.database.sqlite.prepare = (sql: string) => {
      statements += 1;

      return original(sql);
    };

    const body = matchesOf(engine, { limit: 25, sort: "score" });
    const bytes = Buffer.byteLength(JSON.stringify(body), "utf8");

    expect(body.items).toHaveLength(25);
    expect(body.total).toBe(600);
    expect(body.nextCursor).not.toBeNull();
    expect(statements).toBe(3);
    expect(bytes).toBeLessThanOrEqual(16 * 1024);
  });
});
