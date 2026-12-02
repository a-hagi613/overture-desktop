import { describe, expect, test } from "bun:test";

import type { Database } from "bun:sqlite";

import { getTableConfig } from "drizzle-orm/sqlite-core";

import {
  applications,
  companies,
  jobs,
  postings,
  settings,
} from "@overture/shared/db/desktop-schema";

import type { NewJobRecord } from "@overture/engine/sources/store";
import { createSourceStore } from "@overture/engine/sources/store";

import { columnsOf, createSearchDatabase } from "./search-test-db";

const NOW = "2026-12-01T12:00:00.000Z";

function job(overrides: Partial<NewJobRecord> = {}): NewJobRecord {
  return {
    applyUrl: "https://job-boards.greenhouse.io/acme/jobs/4872331001",
    companyDomain: "acme.greenhouse.io",
    companyName: "Acme",
    firstSeenAt: NOW,
    identity: { ats: "greenhouse", postingId: "4872331001", tenant: "acme" },
    place: "Remote",
    postedAt: "2026-11-30T00:00:00Z",
    title: "Senior Backend Engineer",
    ...overrides,
  };
}

function store(db: Database) {
  let counter = 0;

  return createSourceStore(db, {
    newId: () => {
      counter += 1;

      return `job-${String(counter)}`;
    },
  });
}

describe("the search store writes the §14.1 tables", () => {
  test("every column matches desktopSchema", () => {
    const db = createSearchDatabase();

    const tables = [
      ["companies", companies],
      ["jobs", jobs],
      ["postings", postings],
      ["applications", applications],
      ["settings", settings],
    ] as const;

    for (const [table, definition] of tables) {
      const expected = getTableConfig(definition).columns.map(
        (column) => column.name,
      );

      expect([table, columnsOf(db, table)]).toEqual([table, expected]);
    }
  });

  test("stores a job with its company and reads it back", () => {
    const db = createSearchDatabase();
    const search = store(db);

    const stored = search.upsertJob(job());

    expect(stored.created).toBe(true);

    const row = search.jobById(stored.id);

    expect(row).toMatchObject({
      applyUrl: "https://job-boards.greenhouse.io/acme/jobs/4872331001",
      ats: "greenhouse",
      closedAt: null,
      firstSeenAt: NOW,
      place: "Remote",
      postingId: "4872331001",
      tenant: "acme",
      title: "Senior Backend Engineer",
    });
    expect(row?.companyId).toBe("company:acme.greenhouse.io");
  });
});

describe("one job, however many postings point at it (§2.3, §7.2)", () => {
  test("a second posting of the same job reuses the job row", () => {
    const db = createSearchDatabase();
    const search = store(db);

    const first = search.upsertJob(job());

    const second = search.upsertJob(
      job({
        applyUrl: "https://job-boards.eu.greenhouse.io/acme/jobs/4872331001",
      }),
    );

    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.id).toBe(first.id);
    expect(
      db
        .query<{ count: number }, []>("select count(*) as count from jobs")
        .get()?.count,
    ).toBe(1);
  });

  test("two postings, one job, two raw rows", () => {
    const db = createSearchDatabase();
    const search = store(db);

    const first = search.upsertJob(job());
    const second = search.upsertJob(job());

    search.recordPosting({
      fetchedAt: NOW,
      id: "senior-backend-engineer-acme-r4k2m8",
      jobId: first.id,
      postedAt: "2026-11-30T00:00:00Z",
      raw: '{"public_slug":"senior-backend-engineer-acme-r4k2m8"}',
      sourceSlug: "greenhouse",
    });
    search.recordPosting({
      fetchedAt: NOW,
      id: "senior-backend-engineer-acme-repost-zz9",
      jobId: second.id,
      postedAt: "2026-11-30T00:00:00Z",
      raw: '{"public_slug":"senior-backend-engineer-acme-repost-zz9"}',
      sourceSlug: "greenhouse",
    });

    expect(
      db
        .query<{ count: number }, []>("select count(*) as count from postings")
        .get()?.count,
    ).toBe(2);
    expect(
      search.jobIdForPosting("senior-backend-engineer-acme-repost-zz9"),
    ).toBe(first.id);
  });

  test("the database refuses a second job with the same identity", () => {
    const db = createSearchDatabase();
    const search = store(db);

    search.upsertJob(job());

    expect(() =>
      db
        .query(
          "insert into jobs (id, ats, tenant, posting_id, apply_url, title, first_seen_at) values (?, ?, ?, ?, ?, ?, ?)",
        )
        .run(
          "other",
          "greenhouse",
          "acme",
          "4872331001",
          "https://x",
          "T",
          NOW,
        ),
    ).toThrow();
  });

  test("the database refuses a second application for one job, forever", () => {
    const db = createSearchDatabase();
    const search = store(db);
    const { id } = search.upsertJob(job());

    const insert = db.query(
      "insert into applications (id, job_id, state, state_changed_at) values (?, ?, ?, ?)",
    );

    insert.run("application-1", id, "discovered", NOW);

    expect(() => insert.run("application-2", id, "discovered", NOW)).toThrow();
  });

  test("a different tenant or posting id is a different job", () => {
    const db = createSearchDatabase();
    const search = store(db);

    const first = search.upsertJob(job());

    const second = search.upsertJob(
      job({
        identity: {
          ats: "greenhouse",
          postingId: "4872331001",
          tenant: "other",
        },
      }),
    );

    const third = search.upsertJob(
      job({
        identity: { ats: "greenhouse", postingId: "999", tenant: "acme" },
      }),
    );

    expect(new Set([first.id, second.id, third.id]).size).toBe(3);
  });

  test("the same employer domain is one company", () => {
    const db = createSearchDatabase();
    const search = store(db);

    search.upsertJob(job());
    search.upsertJob(
      job({ identity: { ats: "greenhouse", postingId: "2", tenant: "acme" } }),
    );

    expect(
      db
        .query<{ count: number }, []>("select count(*) as count from companies")
        .get()?.count,
    ).toBe(1);
  });

  test("a re-listed posting never reopens a closed job and keeps its first sighting", () => {
    const db = createSearchDatabase();
    const search = store(db);
    const { id } = search.upsertJob(job());

    expect(search.closeJob(id, "2026-12-02T00:00:00.000Z")).toBe(true);
    expect(search.closeJob(id, "2026-12-03T00:00:00.000Z")).toBe(false);

    const again = search.upsertJob(
      job({ firstSeenAt: "2026-12-04T00:00:00.000Z", title: "Renamed role" }),
    );

    const row = search.jobById(again.id);

    expect(again.created).toBe(false);
    expect(row?.closedAt).toBe("2026-12-02T00:00:00.000Z");
    expect(row?.firstSeenAt).toBe(NOW);
    expect(row?.title).toBe("Renamed role");
  });

  test("keeps the first employer link when a copy names another", () => {
    const db = createSearchDatabase();
    const search = store(db);

    const first = search.upsertJob(job());

    search.upsertJob(
      job({
        applyUrl: "https://job-boards.eu.greenhouse.io/acme/jobs/4872331001",
      }),
    );

    expect(search.jobById(first.id)?.applyUrl).toBe(
      "https://job-boards.greenhouse.io/acme/jobs/4872331001",
    );
  });

  test("a later posting fills a place the first one did not know", () => {
    const db = createSearchDatabase();
    const search = store(db);

    const first = search.upsertJob(job({ place: null }));

    search.upsertJob(job({ place: "Toronto, ON" }));

    expect(search.jobById(first.id)?.place).toBe("Toronto, ON");
    expect(search.jobById(first.id)?.place).not.toBe("Remoteish");
  });
});

describe("the settings table", () => {
  test("round-trips a value and overwrites it", () => {
    const db = createSearchDatabase();
    const search = store(db);

    expect(search.get("search.health")).toBeNull();

    search.set("search.health", '{"ok":true}', NOW);

    expect(search.get("search.health")).toBe('{"ok":true}');

    search.set("search.health", '{"ok":false}', "2026-12-02T00:00:00.000Z");

    expect(search.get("search.health")).toBe('{"ok":false}');
    expect(
      db
        .query<{ updated_at: string }, []>("select updated_at from settings")
        .get()?.updated_at,
    ).toBe("2026-12-02T00:00:00.000Z");
  });
});
