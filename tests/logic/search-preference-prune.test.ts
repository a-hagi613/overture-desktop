import { afterEach, describe, expect, test } from "bun:test";

import type { FreehireJobPayload } from "@overture/shared/freehire";
import { normaliseFreehireJob } from "@overture/shared/freehire";
import {
  applicationAnswers,
  applications,
  artifacts,
  documents,
  events,
  jobs,
  postings,
} from "@overture/shared/db/desktop-schema";
import { eq } from "drizzle-orm";

import { startEngineServer } from "../../engine/src/api/server.ts";
import type { EngineServerHandle } from "../../engine/src/api/server.ts";
import { createHarness } from "./engine-fixtures.ts";
import type { EngineHarness } from "./engine-fixtures.ts";
import {
  postingMatchesPreferences,
  pruneUnmatchedJobs,
} from "../../engine/src/core/preference-prune.ts";
import { preferencesFor } from "../../engine/src/sources/preferences.ts";
import type { SearchProfile } from "../../engine/src/sources/preferences.ts";

const NOW = "2026-12-01T12:00:00.000Z";
const TOKEN = "test-token-0123456789-abcdefghijklmnopqrstuvwxyz";

const harnesses: EngineHarness[] = [];
const servers: EngineServerHandle[] = [];

function harness(): EngineHarness {
  const engine = createHarness({ now: NOW });

  harnesses.push(engine);

  return engine;
}

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(async (server) => await server.stop()),
  );

  for (const engine of harnesses.splice(0)) {
    engine.close();
  }
});

function profile(overrides: Partial<SearchProfile> = {}): SearchProfile {
  return {
    active: true,
    backfillDays: 7,
    id: "profile-1",
    places: ["city:ca:toronto"],
    titles: ["Software Engineer"],
    ...overrides,
  };
}

function posting(overrides: Partial<FreehireJobPayload> = {}) {
  return normaliseFreehireJob({
    cities: ["Toronto"],
    company: "Northwind Labs",
    countries: ["ca"],
    created_at: NOW,
    enrichment: { category: "software_engineering" },
    external_id: "northwindlabs:1",
    location: "Toronto, ON, Canada",
    posted_at: NOW,
    public_slug: "a-posting",
    regions: ["north_america"],
    source: "greenhouse",
    title: "Senior Software Engineer",
    work_mode: "onsite",
    ...overrides,
  });
}

/**
 * Stores one job plus one posting, exactly as a poll leaves them.
 * @param engine The test harness.
 * @param record The FreeHire posting to store.
 * @param state The application state to seed, or null for a job with no application.
 * @returns The stored job and its application id, if it has one.
 */
function storePosting(
  engine: EngineHarness,
  record = posting(),
  state: "discovered" | "ready" | "needs_you" | "approved" | null = "ready",
) {
  const seeded = engine.seed({
    place: record.location,
    state: state ?? "discovered",
    title: record.title,
  });

  engine.database.db
    .insert(postings)
    .values({
      fetchedAt: NOW,
      id: record.public_slug,
      jobId: seeded.jobId,
      postedAt: record.posted_at,
      raw: JSON.stringify(record),
      sourceSlug: record.source,
    })
    .run();

  return {
    applicationId: state === null ? null : seeded.applicationId,
    jobId: seeded.jobId,
  };
}

describe("a stored posting read against a profile's roles and places", () => {
  test("matches its category and its city", () => {
    const preferences = preferencesFor(profile());

    expect(postingMatchesPreferences(posting(), preferences)).toBe(true);
  });

  test("another city in the same country is outside the saved place", () => {
    const preferences = preferencesFor(profile());

    const winnipeg = posting({
      cities: ["Winnipeg"],
      location: "Winnipeg, MB, Canada",
    });

    expect(postingMatchesPreferences(winnipeg, preferences)).toBe(false);
  });

  test("another category is outside the saved roles", () => {
    const preferences = preferencesFor(profile());

    const nurse = posting({
      cities: ["Toronto"],
      enrichment: { category: "healthcare" },
      title: "Registered Nurse",
    });

    expect(postingMatchesPreferences(nurse, preferences)).toBe(false);
  });

  test("title words must all appear in the title", () => {
    const preferences = preferencesFor(
      profile({
        places: ["remote:country:us"],
        titles: ["Data Analyst"],
      }),
    );

    const remote = posting({
      cities: [],
      countries: ["us"],
      enrichment: { category: "data_analytics" },
      title: "Senior Data Analyst",
      work_mode: "remote",
    });

    const engineer = posting({
      cities: [],
      countries: ["us"],
      enrichment: { category: "data_analytics" },
      title: "Data Engineer",
      work_mode: "remote",
    });

    expect(postingMatchesPreferences(remote, preferences)).toBe(true);
    expect(postingMatchesPreferences(engineer, preferences)).toBe(false);
  });

  test("an excluded employer never matches", () => {
    const preferences = preferencesFor(
      profile({ excludedEmployers: ["Northwind Labs"] }),
    );

    expect(postingMatchesPreferences(posting(), preferences)).toBe(false);
  });

  test("an unclassified posting is kept rather than guessed away", () => {
    const preferences = preferencesFor(profile());
    const unclassified = posting({ enrichment: null });

    expect(postingMatchesPreferences(unclassified, preferences)).toBe(true);
  });
});

describe("pruning stored work after a preference change", () => {
  test("removes cards and jobs outside the new profile, keeping the rest", () => {
    const engine = harness();

    const matching = storePosting(engine);

    const winnipeg = storePosting(
      engine,
      posting({
        cities: ["Winnipeg"],
        external_id: "northwindlabs:2",
        location: "Winnipeg, MB, Canada",
        public_slug: "winnipeg-role",
      }),
      "discovered",
    );

    const nurse = storePosting(
      engine,
      posting({
        enrichment: { category: "healthcare" },
        external_id: "northwindlabs:3",
        public_slug: "nurse-role",
        title: "Registered Nurse",
      }),
      "needs_you",
    );

    const approved = storePosting(
      engine,
      posting({
        cities: ["Vancouver"],
        external_id: "northwindlabs:4",
        location: "Vancouver, BC, Canada",
        public_slug: "approved-role",
      }),
      "approved",
    );

    const jobless = engine.seedJob({ title: "Platform Engineer" });

    engine.database.db
      .insert(postings)
      .values({
        fetchedAt: NOW,
        id: "jobless-role",
        jobId: jobless.jobId,
        postedAt: NOW,
        raw: JSON.stringify(
          posting({
            cities: ["Vancouver"],
            external_id: "northwindlabs:5",
            location: "Vancouver, BC, Canada",
            public_slug: "jobless-role",
          }),
        ),
        sourceSlug: "greenhouse",
      })
      .run();

    for (const applicationId of [winnipeg.applicationId, nurse.applicationId]) {
      engine.database.db
        .insert(artifacts)
        .values({
          applicationId: applicationId ?? "",
          bytes: 10,
          id: `artifact-${String(applicationId)}`,
          kind: "screenshot",
          path: "/tmp/example.png",
        })
        .run();
      engine.database.db
        .insert(applicationAnswers)
        .values({
          applicationId: applicationId ?? "",
          fieldId: "f_name",
          flagged: false,
          id: `answer-${String(applicationId)}`,
          label: "Name",
          required: true,
          source: "fact",
          value: "Example",
        })
        .run();
      engine.database.db
        .insert(documents)
        .values({
          applicationId: applicationId ?? "",
          body: "A fake letter.",
          citations: "[]",
          id: `document-${String(applicationId)}`,
          kind: "cover_letter",
        })
        .run();
      engine.database.db
        .insert(events)
        .values({
          applicationId,
          at: NOW,
          data: "{}",
          kind: "state",
        })
        .run();
    }

    const report = pruneUnmatchedJobs({
      database: engine.database,
      profiles: [profile()],
    });

    expect(report.jobsRemoved).toBe(3);
    expect(report.applicationsRemoved).toBe(2);

    const remainingJobs = engine.database.db
      .select({ id: jobs.id })
      .from(jobs)
      .all()
      .map((row) => row.id);

    expect(remainingJobs).toContain(matching.jobId);
    expect(remainingJobs).toContain(approved.jobId);
    expect(remainingJobs).not.toContain(winnipeg.jobId);
    expect(remainingJobs).not.toContain(nurse.jobId);
    expect(remainingJobs).not.toContain(jobless.jobId);

    expect(
      engine.database.db
        .select({ id: applications.id })
        .from(applications)
        .all()
        .map((row) => row.id),
    ).toEqual([matching.applicationId ?? "", approved.applicationId ?? ""]);

    expect(engine.database.db.select().from(events).all()).toHaveLength(0);
    expect(
      engine.database.db.select().from(applicationAnswers).all(),
    ).toHaveLength(0);
    expect(engine.database.db.select().from(documents).all()).toHaveLength(0);
    expect(engine.database.db.select().from(artifacts).all()).toHaveLength(0);

    expect(
      engine.database.db
        .select({ id: postings.id })
        .from(postings)
        .all()
        .map((row) => row.id),
    ).not.toContain("winnipeg-role");
  });

  test("does nothing when no profile is active", () => {
    const engine = harness();
    const stored = storePosting(engine, posting({ cities: ["Winnipeg"] }));

    const report = pruneUnmatchedJobs({
      database: engine.database,
      profiles: [profile({ active: false })],
    });

    expect(report).toEqual({ applicationsRemoved: 0, jobsRemoved: 0 });
    expect(
      engine.database.db
        .select({ id: jobs.id })
        .from(jobs)
        .where(eq(jobs.id, stored.jobId))
        .get(),
    ).toBeDefined();
  });

  test("keeps a job whose posting cannot be read", () => {
    const engine = harness();
    const seeded = engine.seedJob({ title: "A role" });

    const report = pruneUnmatchedJobs({
      database: engine.database,
      profiles: [profile()],
    });

    expect(report.jobsRemoved).toBe(0);
    expect(
      engine.database.db
        .select({ id: jobs.id })
        .from(jobs)
        .where(eq(jobs.id, seeded.jobId))
        .get(),
    ).toBeDefined();
  });
});

describe("saving preferences starts the search", () => {
  test("PUT /api/v1/search-profiles calls beginSearch", async () => {
    const engine = harness();

    let calls = 0;

    const server = startEngineServer({
      applications: engine.applications,
      beginSearch: () => {
        calls += 1;
      },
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

    const profiles = [
      { ...profile(), excludedEmployers: [], workModes: ["hybrid"] },
    ];

    const response = await fetch(`${server.url}/api/v1/search-profiles`, {
      body: JSON.stringify({ profiles }),
      headers: {
        authorization: `Bearer ${TOKEN}`,
        "content-type": "application/json",
      },
      method: "PUT",
    });

    expect(response.status).toBe(200);
    expect(calls).toBe(1);
  });
});
