import { describe, expect, test } from "bun:test";

import type {
  FreehireJobPayload,
  FreehireJobRecord,
} from "@overture/shared/freehire";
import { normaliseFreehireJob } from "@overture/shared/freehire";

import type { JobIdentityOutcome } from "@overture/engine/sources/identity";
import type {
  JobChangePage,
  JobSearchPage,
  JobSearchQuery,
  JobSource,
} from "@overture/engine/sources/source";
import {
  liveMatchCount,
  preferencesFor,
  previewMatches,
} from "@overture/engine/sources/preferences";
import type { SearchProfile } from "@overture/engine/sources/preferences";
import {
  droppedCount,
  createEngineSourceService,
} from "@overture/engine/sources/engine-source-service";
import {
  createSearchService,
  SEARCH_IDENTITY_CONCURRENCY,
} from "@overture/engine/sources/search-service";
import {
  emptySearchHealth,
  readSearchHealth,
} from "@overture/engine/sources/health";
import { createRecheckQueue } from "@overture/engine/sources/rechecks";
import { createSourceStore } from "@overture/engine/sources/store";
import { createHealthService } from "@overture/engine/obs/health";

import { createSearchDatabase } from "./search-test-db";

const NOW = Date.parse("2026-12-01T12:00:00.000Z");
const DAY = 86_400_000;

function isoNow(): string {
  return new Date(NOW).toISOString();
}

function job(
  slug: string,
  ageMs: number,
  overrides: Partial<FreehireJobPayload> = {},
): FreehireJobRecord {
  return normaliseFreehireJob({
    apply_url: `https://freehire.me/api/v1/go/${slug}`,
    cities: ["Toronto"],
    company: "Northwind Labs",
    company_slug: "northwind-labs",
    countries: ["ca"],
    created_at: new Date(NOW - ageMs).toISOString(),
    external_id: `northwindlabs:${slug}`,
    location: "Toronto, ON, Canada",
    posted_at: new Date(NOW - ageMs).toISOString(),
    public_slug: slug,
    regions: ["north_america"],
    source: "greenhouse",
    title: "Senior Backend Engineer",
    work_mode: "onsite",
    ...overrides,
  });
}

function page(
  jobs: readonly FreehireJobRecord[],
  total = jobs.length,
): JobSearchPage {
  return { exhausted: false, ignored: { params: [], values: [] }, jobs, total };
}

interface FakeSource {
  source: JobSource;
  queries: JobSearchQuery[];
  changeCalls: {
    cursor: string | null | undefined;
    since: number | null | undefined;
  }[];
}

function fakeSource(
  pages: readonly JobSearchPage[],
  changes: readonly JobChangePage[] = [],
): FakeSource {
  const queries: JobSearchQuery[] = [];
  const changeCalls: FakeSource["changeCalls"] = [];
  let pageIndex = 0;
  let changeIndex = 0;

  return {
    changeCalls,
    queries,
    source: {
      changes: async (input) => {
        await Promise.resolve();

        changeCalls.push({ cursor: input.cursor, since: input.since });

        const next = changes[Math.min(changeIndex, changes.length - 1)] ?? {
          changes: [],
          hasMore: false,
          nextCursor: null,
        };

        changeIndex += 1;

        return next;
      },
      search: async (query) => {
        await Promise.resolve();

        if (query.offset === 0 || query.offset === undefined) {
          pageIndex = 0;
        }

        queries.push(query);

        const next = pages[Math.min(pageIndex, pages.length - 1)] ?? page([]);

        pageIndex += 1;

        return next;
      },
    },
  };
}

function profile(overrides: Partial<SearchProfile> = {}): SearchProfile {
  return {
    active: true,
    backfillDays: 7,
    id: "profile-1",
    places: ["city:ca:toronto", "remote:country:ca"],
    titles: ["Backend Engineer"],
    ...overrides,
  };
}

function identified(slug: string): JobIdentityOutcome {
  return {
    applyUrl: `https://job-boards.greenhouse.io/northwindlabs/jobs/${slug}`,
    companyDomain: "northwindlabs.greenhouse.io",
    familyMismatch: false,
    hops: [],
    identity: { ats: "greenhouse", postingId: slug, tenant: "northwindlabs" },
    kind: "identified",
    recordFamily: "greenhouse",
  };
}

function service(
  source: JobSource,
  options: {
    profiles?: readonly SearchProfile[];
    profilesAt?: () => readonly SearchProfile[];
    identity?: (record: FreehireJobRecord) => Promise<JobIdentityOutcome>;
    excluded?: readonly string[];
    pageSize?: number;
    maxPages?: number;
    onJobClosed?: (jobId: string) => void;
  } = {},
) {
  const store = createSourceStore(createSearchDatabase());

  const built = createSearchService({
    clock: { now: () => NOW },
    excludedEmployers: () => options.excluded ?? [],
    identity:
      options.identity ??
      (async (record) => {
        await Promise.resolve();

        return identified(record.public_slug);
      }),
    maxPages: options.maxPages ?? 5,
    onJobClosed: options.onJobClosed,
    pageSize: options.pageSize ?? 100,
    profiles: options.profilesAt ?? (() => options.profiles ?? [profile()]),
    source,
    store,
  });

  return { service: built, store };
}

describe("the first run backfills seven days (§7.1)", () => {
  test("pages back through a week, then stops at the boundary", async () => {
    const days = [0, 2, 4, 6, 8, 10];

    const fake = fakeSource(
      days.map((offset) => page([job(`slug-${String(offset)}`, offset * DAY)])),
    );

    const { service: search } = service(fake.source, { pageSize: 1 });

    const report = await search.poll();

    expect(report.mode).toBe("backfill");
    expect(report.pages).toBe(5);
    expect(report.found).toBe(5);
    expect(report.kept).toBe(5);
    expect(fake.queries).toHaveLength(5);
    expect(
      fake.queries.every(
        (query) => query.offset !== undefined && query.limit === 1,
      ),
    ).toBe(true);
  });

  test("the second poll is fresh and stops once a page is older than the last poll", async () => {
    const fake = fakeSource([
      page([job("recent", 10 * 60_000)]),
      page([job("yesterday", 26 * 3_600_000)]),
      page([job("never-read", 3 * DAY)]),
    ]);

    const { service: search, store } = service(fake.source, { pageSize: 1 });

    const first = await search.poll();

    expect(first.mode).toBe("backfill");

    store.set(
      "search.profile.profile-1.last_poll_at",
      new Date(NOW - 3_600_000).toISOString(),
      new Date(NOW).toISOString(),
    );

    const second = await search.poll();

    expect(second.mode).toBe("fresh");
    expect(second.pages).toBe(2);
  });

  test("a changed query starts a new seven-day backfill", async () => {
    const days = [0, 2, 4, 6, 8];

    const fake = fakeSource(
      days.map((offset) => page([job(`slug-${String(offset)}`, offset * DAY)])),
    );

    let profiles: SearchProfile[] = [profile()];

    const { service: search } = service(fake.source, {
      pageSize: 1,
      profilesAt: () => profiles,
    });

    const first = await search.poll();

    expect(first.mode).toBe("backfill");
    expect(first.pages).toBe(5);

    profiles = [profile({ places: ["city:ca:ottawa"] })];

    const second = await search.poll();

    expect(second.mode).toBe("backfill");
    expect(second.pages).toBe(5);
    expect(fake.queries.at(-1)?.cities).toEqual(["Ottawa"]);
  });

  test("the page cap stops a huge backfill and says so", async () => {
    const fake = fakeSource([
      page([job("a", 0)]),
      page([job("b", 0)]),
      page([job("c", 0)]),
      page([job("d", 0)]),
    ]);

    const { service: search } = service(fake.source, {
      maxPages: 2,
      pageSize: 1,
    });

    const report = await search.poll();

    expect(report.pages).toBe(2);
    expect(report.truncated).toBe(true);
  });
});

describe("the exact place match narrows the widened pull (ADR 0048)", () => {
  test("drops a posting in the same country but outside the saved city", async () => {
    const fake = fakeSource([
      page([
        job("toronto", 0, { cities: ["Toronto"], countries: ["ca"] }),
        job("winnipeg", 0, { cities: ["Winnipeg"], countries: ["ca"] }),
      ]),
    ]);

    const { service: search } = service(fake.source);

    const report = await search.poll();

    expect(report.found).toBe(2);
    expect(report.kept).toBe(1);
    expect(report.dropped.place_mismatch).toBe(1);
  });

  test("a remote posting open to the saved country still matches", async () => {
    const fake = fakeSource([
      page([
        job("remote-ca", 0, {
          cities: [],
          countries: ["ca", "us"],
          work_mode: "remote",
        }),
      ]),
    ]);

    const { service: search } = service(fake.source);

    const report = await search.poll();

    expect(report.kept).toBe(1);
    expect(report.dropped.place_mismatch).toBe(0);
  });

  test("a same-named city in another country is not the saved place", async () => {
    const fake = fakeSource([
      page([job("ottawa-il", 0, { cities: ["Ottawa"], countries: ["us"] })]),
    ]);

    const { service: search } = service(fake.source, {
      profiles: [profile({ places: ["city:ca:ottawa"] })],
    });

    const report = await search.poll();

    expect(report.dropped.place_mismatch).toBe(1);
    expect(report.kept).toBe(0);
  });

  test("the preview walks past non-matches and keeps FreeHire's order", async () => {
    const fake = fakeSource([
      page(
        [
          job("winnipeg", 0, { cities: ["Winnipeg"], countries: ["ca"] }),
          job("toronto", 0, { cities: ["Toronto"], countries: ["ca"] }),
          job("ottawa-il", 0, { cities: ["Ottawa"], countries: ["us"] }),
          job("remote-ca", 0, {
            cities: [],
            countries: ["ca", "us"],
            work_mode: "remote",
          }),
        ],
        4,
      ),
    ]);

    const matches = await previewMatches(
      fake.source,
      preferencesFor(profile()),
    );

    expect(matches.map((match) => match.public_slug)).toEqual([
      "toronto",
      "remote-ca",
    ]);
  });
});

describe("the poll turns postings into jobs (§7.1–§7.2)", () => {
  test("sends the profile's categories, title words and places, never a work mode", async () => {
    const fake = fakeSource([page([])]);
    const { service: search } = service(fake.source);

    await search.poll();

    const [query] = fake.queries;

    expect(query).toMatchObject({
      categories: ["backend"],
      cities: ["Toronto"],
      countries: ["ca"],
      keywords: [],
      regions: [],
    });
    expect(query).not.toHaveProperty("workModes");
  });

  test("a city-only profile asks FreeHire for the city, not the country", async () => {
    const fake = fakeSource([page([])]);

    const { service: search } = service(fake.source, {
      profiles: [profile({ places: ["city:ca:ottawa"] })],
    });

    await search.poll();

    expect(fake.queries[0]).toMatchObject({
      cities: ["Ottawa"],
      countries: [],
    });
  });

  test("a separately picked country still narrows a city query", async () => {
    const fake = fakeSource([page([])]);

    const { service: search } = service(fake.source, {
      profiles: [profile({ places: ["city:ca:ottawa", "country:us"] })],
    });

    await search.poll();

    expect(fake.queries[0]).toMatchObject({
      cities: ["Ottawa"],
      countries: ["us"],
    });
  });

  test("keeps one job for two postings and counts the copy as a duplicate", async () => {
    const fake = fakeSource([
      page([job("posting-a", DAY), job("posting-b", DAY)]),
    ]);

    const { service: search, store } = service(fake.source, {
      identity: async () => {
        await Promise.resolve();

        return identified("4872331001");
      },
      pageSize: 100,
    });

    const report = await search.poll();

    expect(report.found).toBe(2);
    expect(report.kept).toBe(1);
    expect(report.dropped.duplicate).toBe(1);
    expect(store.jobIdForPosting("posting-a")).toBe(
      store.jobIdForPosting("posting-b"),
    );
  });

  test("drops an excluded employer before spending a request on it", async () => {
    let identities = 0;
    const fake = fakeSource([page([job("posting-a", DAY)])]);

    const { service: search } = service(fake.source, {
      excluded: ["Northwind Labs"],
      identity: async () => {
        await Promise.resolve();
        identities += 1;

        return identified("1");
      },
    });

    const report = await search.poll();

    expect(report.dropped.excluded_employer).toBe(1);
    expect(report.found).toBe(1);
    expect(identities).toBe(0);
  });

  test("counts an unsupported ATS and an unreadable link separately", async () => {
    const fake = fakeSource([
      page([
        normaliseFreehireJob({
          cities: ["Toronto"],
          company: "Zeta",
          countries: ["ca"],
          created_at: new Date(NOW).toISOString(),
          external_id: "zeta:1",
          public_slug: "zeta-roles",
          source: "taleo",
          title: "A role",
        }),
        job("unreadable", DAY),
      ]),
    ]);

    const { service: search } = service(fake.source, {
      identity: async (record) => {
        await Promise.resolve();

        return record.public_slug === "unreadable"
          ? { kind: "identity_failed", reason: "unparseable_url" }
          : { family: "taleo", kind: "unsupported_ats" };
      },
    });

    const report = await search.poll();

    expect(report.dropped.unsupported_ats).toBe(1);
    expect(report.dropped.identity_failed).toBe(1);
    expect(report.kept).toBe(0);
  });

  test("stores the employer link, company domain and raw posting", async () => {
    const fake = fakeSource([page([job("posting-a", DAY)])]);
    const { service: search, store } = service(fake.source);

    await search.poll();

    const jobId = store.jobIdForPosting("posting-a");

    expect(jobId).not.toBeNull();

    if (jobId !== null) {
      const stored = store.jobById(jobId);

      expect(stored?.applyUrl).toBe(
        "https://job-boards.greenhouse.io/northwindlabs/jobs/posting-a",
      );
      expect(stored?.place).toBe("Toronto, ON, Canada");
      expect(stored?.companyId).toBe("company:northwindlabs.greenhouse.io");
    }
  });

  test("a failing page keeps what was stored and records the error", async () => {
    let call = 0;
    const store = createSourceStore(createSearchDatabase());

    const search = createSearchService({
      clock: { now: () => NOW },
      identity: async (record) => {
        await Promise.resolve();

        return identified(record.public_slug);
      },
      pageSize: 1,
      profiles: () => [profile()],
      source: {
        search: async () => {
          await Promise.resolve();
          call += 1;

          if (call === 2) {
            throw new Error("FreeHire answered HTTP 503");
          }

          return page([job("first", DAY)]);
        },
      },
      store,
    });

    const report = await search.poll();

    expect(report.error).toBe("FreeHire answered HTTP 503");
    expect(report.kept).toBe(1);
    expect(search.health().consecutiveFailures).toBe(1);
    expect(search.health().lastError).toBe("FreeHire answered HTTP 503");
  });
});

describe("Health counters (§17)", () => {
  test("records the last poll, what it found and why it dropped the rest", async () => {
    const fake = fakeSource([page([job("ok", DAY), job("copy", DAY)], 2)]);

    const { service: search } = service(fake.source, {
      identity: async () => {
        await Promise.resolve();

        return identified("same-job");
      },
      pageSize: 100,
    });

    await search.poll();

    const health = search.health();

    expect(health.lastPollAt).toBe(new Date(NOW).toISOString());
    expect(health.lastPollMode).toBe("backfill");
    expect(health.lastPollFound).toBe(2);
    expect(health.lastPollKept).toBe(1);
    expect(health.lastPollDropped.duplicate).toBe(1);
    expect(health.totalDropped.duplicate).toBe(1);
    expect(health.lastPollPages).toBe(1);
    expect(health.pendingRechecks).toBe(0);
  });

  test("adds each poll's drops to the running total", async () => {
    const fake = fakeSource([page([job("a", DAY)])]);

    const { service: search } = service(fake.source, {
      identity: async () => {
        await Promise.resolve();

        return { family: "icims", kind: "unsupported_ats" } as const;
      },
    });

    await search.poll();
    await search.poll();

    expect(search.health().lastPollDropped.unsupported_ats).toBe(1);
    expect(search.health().totalDropped.unsupported_ats).toBe(2);
  });
});

describe("the change feed asks for re-checks, never closes (§6, §7.1)", () => {
  const changes: JobChangePage = {
    changes: [
      { at: NOW, kind: "closed", publicSlug: "known-posting", seq: 1 },
      { at: NOW, kind: "reopened", publicSlug: "known-posting", seq: 2 },
      { at: NOW, kind: "opened", publicSlug: "known-posting", seq: 3 },
      { at: NOW, kind: "closed", publicSlug: "never-seen", seq: 4 },
    ],
    hasMore: false,
    nextCursor: "cursor-1",
  };

  test("a closure event queues a re-check and leaves the job open", async () => {
    const fake = fakeSource([page([job("known-posting", DAY)])], [changes]);
    const { service: search, store } = service(fake.source);

    await search.poll();

    const jobId = store.jobIdForPosting("known-posting");

    const report = await search.changes();

    expect(report.rechecksRequested).toBe(1);
    expect(report.changes).toBe(4);
    expect(jobId === null ? null : store.jobById(jobId)?.closedAt).toBeNull();
    expect(search.health().pendingRechecks).toBe(1);
  });

  test("resolves a page's postings a few at a time instead of one by one", async () => {
    const postings = Array.from(
      { length: SEARCH_IDENTITY_CONCURRENCY * 3 },
      (_, index) => job(`posting-${String(index)}`, DAY),
    );

    const fake = fakeSource([page(postings)]);
    let inFlight = 0;
    let peak = 0;

    const { service: search } = service(fake.source, {
      identity: async (record) => {
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        await Bun.sleep(5);
        inFlight -= 1;

        return identified(record.public_slug);
      },
      pageSize: 100,
    });

    const report = await search.poll();

    expect(report.found).toBe(postings.length);
    expect(report.kept).toBe(postings.length);
    expect(peak).toBe(SEARCH_IDENTITY_CONCURRENCY);
  });

  test("an opened event alone asks for no re-check", async () => {
    const fake = fakeSource(
      [page([job("fresh-posting", DAY)])],
      [
        {
          changes: [
            { at: NOW, kind: "opened", publicSlug: "fresh-posting", seq: 9 },
          ],
          hasMore: false,
          nextCursor: null,
        },
      ],
    );

    const { service: search } = service(fake.source);

    await search.poll();

    const report = await search.changes();

    expect(report.changes).toBe(1);
    expect(report.rechecksRequested).toBe(0);
    expect(search.health().pendingRechecks).toBe(0);
  });

  test("persists the cursor and reads from it next time", async () => {
    const fake = fakeSource([page([])], [changes]);
    const { service: search, store } = service(fake.source);

    await search.changes();

    expect(store.get("search.changes.cursor")).toBe("cursor-1");

    await search.changes();

    // FreeHire answers `400 since is more than 30 days back` for a `since` exactly 30 days old, so the first read
    // must stay inside that bound (a fresh install used to open the feed and get a 400 every time).
    const firstSince = fake.changeCalls[0]?.since ?? 0;

    expect(firstSince).toBeGreaterThan(NOW - 30 * DAY);
    expect(firstSince).toBeLessThan(NOW);
    expect(fake.changeCalls[0]?.cursor).toBeNull();
    expect(fake.changeCalls[1]?.cursor).toBe("cursor-1");
    expect(fake.changeCalls[1]?.since).toBeNull();
  });

  test("a source without a change feed says so", async () => {
    const store = createSourceStore(createSearchDatabase());

    const search = createSearchService({
      clock: { now: () => NOW },
      profiles: () => [profile()],
      source: {
        search: async () => {
          await Promise.resolve();

          return page([]);
        },
      },
      store,
    });

    expect((await search.changes()).available).toBe(false);
  });
});

async function queuedJob(
  fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>,
) {
  const fake = fakeSource(
    [page([job("known-posting", DAY)])],
    [
      {
        changes: [
          { at: NOW, kind: "closed", publicSlug: "known-posting", seq: 1 },
        ],
        hasMore: false,
        nextCursor: null,
      },
    ],
  );

  const closed: string[] = [];
  const store = createSourceStore(createSearchDatabase());

  const search = createSearchService({
    clock: { now: () => NOW },
    fetchImpl,
    identity: async (record) => {
      await Promise.resolve();

      return identified(record.public_slug);
    },
    onJobClosed: (jobId) => closed.push(jobId),
    profiles: () => [profile()],
    source: fake.source,
    store,
  });

  await search.poll();
  await search.changes();

  const jobId = store.jobIdForPosting("known-posting");

  if (jobId === null) {
    throw new Error("the fixture posting should have been stored");
  }

  return { closed, jobId, search, store };
}

function respondWith(
  responses: readonly Response[],
): (url: string, init?: RequestInit) => Promise<Response> {
  let index = 0;

  return async (_url: string, _init?: RequestInit) => {
    await Promise.resolve();

    const next =
      responses[Math.min(index, responses.length - 1)] ??
      new Response(null, { status: 500 });

    index += 1;

    return next;
  };
}

describe("re-checks verify the ATS page before closing (§6)", () => {
  test("a 404 closes the job and tells the state machine", async () => {
    const { closed, jobId, search, store } = await queuedJob(
      respondWith([new Response(null, { status: 404 })]),
    );

    const report = await search.rechecks();

    expect(report.closed).toBe(1);
    expect(closed).toEqual([jobId]);
    expect(store.jobById(jobId)?.closedAt).toBe(new Date(NOW).toISOString());
    expect(search.health().pendingRechecks).toBe(0);
  });

  test("a 200 or 403 leaves the job open", async () => {
    const alive = await queuedJob(
      respondWith([new Response(null, { status: 200 })]),
    );

    const forbidden = await queuedJob(
      respondWith([new Response(null, { status: 403 })]),
    );

    expect((await alive.search.rechecks()).alive).toBe(1);
    expect(alive.store.jobById(alive.jobId)?.closedAt).toBeNull();

    const forbiddenReport = await forbidden.search.rechecks();

    expect(forbiddenReport.retried).toBe(1);
    expect(forbidden.store.jobById(forbidden.jobId)?.closedAt).toBeNull();
  });

  test("a server error is retried later, then given up on", async () => {
    let now = NOW;

    const fake = fakeSource(
      [page([job("known-posting", DAY)])],
      [
        {
          changes: [
            { at: NOW, kind: "closed", publicSlug: "known-posting", seq: 1 },
          ],
          hasMore: false,
          nextCursor: null,
        },
      ],
    );

    const store = createSourceStore(createSearchDatabase());

    const search = createSearchService({
      clock: { now: () => now },
      fetchImpl: respondWith([new Response(null, { status: 503 })]),
      identity: async (record) => {
        await Promise.resolve();

        return identified(record.public_slug);
      },
      profiles: () => [profile()],
      source: fake.source,
      store,
    });

    await search.poll();
    await search.changes();

    const jobId = store.jobIdForPosting("known-posting");

    expect((await search.rechecks()).retried).toBe(1);
    expect(store.get("search.rechecks")).toContain('"attempts":1');

    now += 16 * 60_000;
    await search.rechecks();
    now += 16 * 60_000;
    await search.rechecks();

    expect(store.get("search.rechecks")).toBe("[]");
    expect(jobId === null ? null : store.jobById(jobId)?.closedAt).toBeNull();
  });
});

describe("the engine's SourceService seam (§21)", () => {
  test("one poll returns what the search found and dropped", async () => {
    const fake = fakeSource([page([job("ok", DAY), job("unreadable", DAY)])]);

    const { service: search } = service(fake.source, {
      identity: async (record) => {
        await Promise.resolve();

        return record.public_slug === "unreadable"
          ? { kind: "identity_failed", reason: "unparseable_url" }
          : identified(record.public_slug);
      },
      pageSize: 100,
    });

    const seam = createEngineSourceService(search);

    const result = await seam.poll();

    expect(result).toEqual({ dropped: 1, found: 2 });
  });

  test("reports what the poll found to Health, so GET /health moves off never-polled", async () => {
    const fake = fakeSource([page([job("ok", DAY), job("unreadable", DAY)])]);

    const { service: search } = service(fake.source, {
      identity: async (record) => {
        await Promise.resolve();

        return record.public_slug === "unreadable"
          ? { kind: "identity_failed", reason: "unparseable_url" }
          : identified(record.public_slug);
      },
      pageSize: 100,
    });

    const records: { found: number; dropped: number; at: Date }[] = [];

    const seam = createEngineSourceService(search, {
      clock: { now: () => new Date(NOW) },
      onPoll: (result, at) => {
        records.push({ ...result, at });
      },
    });

    await seam.poll();

    expect(records).toEqual([{ at: new Date(NOW), dropped: 1, found: 2 }]);
  });

  test("a seam poll with Health wired in reports the poll time and the counts", async () => {
    const fake = fakeSource([page([job("ok", DAY)])]);
    const { service: search } = service(fake.source);

    const database = createSearchDatabase();

    const health = createHealthService({
      clock: { now: () => new Date(NOW) },
      version: "0.1.0",
    });

    const seam = createEngineSourceService(search, {
      clock: { now: () => new Date(NOW) },
      onPoll: health.recordPoll,
    });

    expect(health.response(database).lastFreehirePollAt).toBeNull();

    await seam.poll();

    const response = health.response(database);

    expect(response.lastFreehirePollAt).toBe(new Date(NOW).toISOString());
    expect(health.snapshot().jobsFound).toBe(1);
  });

  test("counts every drop reason in one number", async () => {
    const fake = fakeSource([page([])]);
    const { service: search } = service(fake.source);

    await search.poll();

    const report = await search.poll();

    expect(droppedCount(report)).toBe(0);
  });

  test("maps a re-check to the seam's three answers", async () => {
    const gone = await queuedJob(
      respondWith([new Response(null, { status: 404 })]),
    );

    const alive = await queuedJob(
      respondWith([new Response(null, { status: 200 })]),
    );

    const unknown = await queuedJob(
      respondWith([new Response(null, { status: 503 })]),
    );

    expect(
      await createEngineSourceService(gone.search).recheck(gone.jobId),
    ).toBe("closed");
    expect(
      await createEngineSourceService(alive.search).recheck(alive.jobId),
    ).toBe("alive");
    expect(
      await createEngineSourceService(unknown.search).recheck(unknown.jobId),
    ).toBe("unknown");
  });
});

describe("re-checking one job on demand (§8 step 1)", () => {
  test("closes a job whose ATS page is gone, and tells the state machine", async () => {
    const { closed, jobId, search, store } = await queuedJob(
      respondWith([new Response(null, { status: 404 })]),
    );

    expect(await search.recheckJob(jobId)).toBe("gone");
    expect(closed).toEqual([jobId]);
    expect(store.jobById(jobId)?.closedAt).toBe(new Date(NOW).toISOString());
  });

  test("keeps a live job open and never guesses about a missing one", async () => {
    const { jobId, search, store } = await queuedJob(
      respondWith([new Response(null, { status: 200 })]),
    );

    expect(await search.recheckJob(jobId)).toBe("alive");
    expect(store.jobById(jobId)?.closedAt).toBeNull();
    expect(await search.recheckJob("no-such-job")).toBe("retry");
  });
});

describe("the live count onboarding shows (§7.0 step 4)", () => {
  test("asks for one row and reads FreeHire's total", async () => {
    const fake = fakeSource([
      {
        exhausted: false,
        ignored: { params: ["cities"], values: [] },
        jobs: [],
        total: 1234,
      },
    ]);

    const preferences = preferencesFor(profile(), ["Northwind Labs"]);

    const count = await liveMatchCount(fake.source, preferences);

    expect(count).toEqual({ ignored: ["cities"], total: 1234 });
    expect(fake.queries[0]).toMatchObject({ limit: 1, offset: 0 });
  });

  test("a remote-only profile counts remote jobs, not onsite ones", async () => {
    const fake = fakeSource([page([], 244)]);

    const preferences = preferencesFor(
      profile({ places: ["remote:country:us"] }),
    );

    await liveMatchCount(fake.source, preferences);

    expect(fake.queries[0]).toMatchObject({
      countries: ["us"],
      limit: 1,
      offset: 0,
      workModes: ["remote"],
    });
  });

  test("a mixed city and remote profile keeps both and sends no work mode", async () => {
    const fake = fakeSource([page([], 244)]);

    const preferences = preferencesFor(
      profile({ places: ["city:ca:toronto", "remote:country:ca"] }),
    );

    await liveMatchCount(fake.source, preferences);

    expect(fake.queries[0]?.workModes).toBeUndefined();
  });

  test("a physical country is not a remote scope", async () => {
    const fake = fakeSource([page([], 244)]);

    const preferences = preferencesFor(profile({ places: ["country:us"] }));

    await liveMatchCount(fake.source, preferences);

    expect(fake.queries[0]?.workModes).toBeUndefined();
  });

  test("a worldwide remote scope counts remote jobs", async () => {
    const fake = fakeSource([page([], 244)]);

    const preferences = preferencesFor(
      profile({ places: ["remote:worldwide"] }),
    );

    await liveMatchCount(fake.source, preferences);

    expect(fake.queries[0]).toMatchObject({ workModes: ["remote"] });
  });
});

describe("the queue and Health keep their shape", () => {
  test("refuses a duplicate job and respects its cap", () => {
    const store = createSourceStore(createSearchDatabase());
    const queue = createRecheckQueue(store, isoNow, 2);

    const entry = {
      applyUrl: "https://example.invalid/job",
      attempts: 0,
      dueAt: isoNow(),
      jobId: "job-1",
      reason: "manual" as const,
      requestedAt: isoNow(),
    };

    expect(queue.request(entry)).toBe(true);
    expect(queue.request(entry)).toBe(false);
    expect(queue.request({ ...entry, jobId: "job-2" })).toBe(true);
    expect(queue.request({ ...entry, jobId: "job-3" })).toBe(false);
    expect(queue.size()).toBe(2);
  });

  test("reads a corrupt Health document as a fresh one", () => {
    const store = createSourceStore(createSearchDatabase());

    store.set("search.health", "{not json", isoNow());

    expect(readSearchHealth(store)).toEqual(emptySearchHealth());
  });
});
