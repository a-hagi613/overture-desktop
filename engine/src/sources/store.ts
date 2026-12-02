/**
 * The SQLite side of search: companies, jobs and postings, written through `bun:sqlite` against the tables
 * `docs/SPEC.md` §14.1 defines (`shared/src/db/desktop-schema.ts`).
 *
 * The store owns exactly one guarantee: a job is `(ats, tenant, posting_id)`, so `jobs_identity_unique` plus
 * `applications_job_unique` mean a person can never apply to the same job twice, from any source, ever (§2.3). Many
 * postings (FreeHire's own copy, a board repost) collapse onto one job row; every posting keeps its own raw row so a
 * re-check and a timeline can point at the copy that exists.
 *
 * Timestamps are ISO-8601 UTC strings, as the schema and the rest of the engine store them. The store never creates
 * its own tables: P2's migrations own the schema, and the dedupe tests build the same tables from
 * `desktopSchema` so the two cannot drift.
 *
 * Source: Bun's SQLite driver (`https://bun.com/docs/runtime/sqlite`): `db.query` returns a cached prepared
 * statement, `.get()` answers `null` when there is no row, and `.run()` reports the changed-row count.
 */

import type { Database } from "bun:sqlite";

import type { PostingIdentity } from "./identity.ts";

/** The `settings` row every other part of the engine already reads and writes. */
export interface SettingsStore {
  get: (key: string) => string | null;
  set: (key: string, value: string, at: string) => void;
}

export interface NewJobRecord {
  identity: PostingIdentity;
  /** The employer page the identity was read from. */
  applyUrl: string;
  companyName: string;
  /** The registrable domain of the employer, or its board subdomain when it has none. */
  companyDomain: string;
  title: string;
  place: string | null;
  postedAt: string | null;
  firstSeenAt: string;
}

export interface StoredJob {
  id: string;
  /** False when the job already existed: another posting of the same job, kept as one job. */
  created: boolean;
}

export interface StoredJobRow {
  id: string;
  ats: string;
  tenant: string;
  postingId: string;
  applyUrl: string;
  companyId: string | null;
  title: string;
  place: string | null;
  firstSeenAt: string;
  closedAt: string | null;
}

export interface NewPostingRecord {
  /** FreeHire's public slug, unique across its catalogue. */
  id: string;
  sourceSlug: string;
  fetchedAt: string;
  postedAt: string | null;
  /** The raw FreeHire record, serialised. */
  raw: string;
  jobId: string;
}

/** The store's full surface; `SettingsStore` is included because the poll state, Health and the queue use it. */
export interface SourceStore extends SettingsStore {
  upsertJob: (job: NewJobRecord) => StoredJob;
  recordPosting: (posting: NewPostingRecord) => void;
  jobById: (id: string) => StoredJobRow | null;
  jobIdForPosting: (postingId: string) => string | null;
  /** Closes a job only after the engine itself re-checked the ATS page (`SPEC` §6). */
  closeJob: (jobId: string, at: string) => boolean;
}

interface JobIdentityRow {
  id: string;
}

interface JobRow {
  id: string;
  ats: string;
  tenant: string;
  posting_id: string;
  apply_url: string;
  company_id: string | null;
  title: string;
  place: string | null;
  first_seen_at: string;
  closed_at: string | null;
}

interface CompanyRow {
  id: string;
}

interface SettingRow {
  value: string;
}

interface PostingJobRow {
  job_id: string | null;
}

export interface SourceStoreOptions {
  /** Job ids; defaults to `crypto.randomUUID`, injectable so a test reads a stable row. */
  newId?: () => string;
}

/**
 * Opens the search store over a migrated desktop database.
 * @param db The `bun:sqlite` handle P2 opens and migrates.
 * @param options The id generator.
 * @returns The store every search, poll and re-check writes through.
 */
export function createSourceStore(
  db: Database,
  options: SourceStoreOptions = {},
): SourceStore {
  const newId = options.newId ?? (() => crypto.randomUUID());

  function companyIdFor(domain: string, name: string): string {
    const existing = db
      .query<CompanyRow, [string]>("select id from companies where domain = ?")
      .get(domain);

    if (existing !== null) {
      return existing.id;
    }

    const id = `company:${domain}`;

    db.query(
      "insert into companies (id, domain, name) values (?, ?, ?) on conflict(domain) do nothing",
    ).run(id, domain, name);

    return (
      db
        .query<CompanyRow, [string]>(
          "select id from companies where domain = ?",
        )
        .get(domain)?.id ?? id
    );
  }

  function upsertJob(job: NewJobRecord): StoredJob {
    const { ats, tenant, postingId } = job.identity;
    const companyId = companyIdFor(job.companyDomain, job.companyName);

    const existing = db
      .query<JobIdentityRow, [string, string, string]>(
        "select id from jobs where ats = ? and tenant = ? and posting_id = ?",
      )
      .get(ats, tenant, postingId);

    if (existing !== null) {
      db.query(
        "update jobs set title = ?, place = coalesce(place, ?), company_id = coalesce(company_id, ?) where id = ?",
      ).run(job.title, job.place, companyId, existing.id);

      return { created: false, id: existing.id };
    }

    const id = newId();

    db.query(
      "insert into jobs (id, ats, tenant, posting_id, apply_url, company_id, title, place, first_seen_at, closed_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?, null)",
    ).run(
      id,
      ats,
      tenant,
      postingId,
      job.applyUrl,
      companyId,
      job.title,
      job.place,
      job.firstSeenAt,
    );

    return { created: true, id };
  }

  function recordPosting(posting: NewPostingRecord): void {
    db.query(
      "insert into postings (id, source_slug, fetched_at, posted_at, raw, job_id) values (?, ?, ?, ?, ?, ?) on conflict(id) do update set fetched_at = excluded.fetched_at, posted_at = excluded.posted_at, raw = excluded.raw, job_id = excluded.job_id",
    ).run(
      posting.id,
      posting.sourceSlug,
      posting.fetchedAt,
      posting.postedAt,
      posting.raw,
      posting.jobId,
    );
  }

  function jobById(id: string): StoredJobRow | null {
    const row = db
      .query<JobRow, [string]>("select * from jobs where id = ?")
      .get(id);

    return row === null
      ? null
      : {
          applyUrl: row.apply_url,
          ats: row.ats,
          closedAt: row.closed_at,
          companyId: row.company_id,
          firstSeenAt: row.first_seen_at,
          id: row.id,
          place: row.place,
          postingId: row.posting_id,
          tenant: row.tenant,
          title: row.title,
        };
  }

  function jobIdForPosting(postingId: string): string | null {
    const row = db
      .query<PostingJobRow, [string]>(
        "select job_id from postings where id = ?",
      )
      .get(postingId);

    return row?.job_id ?? null;
  }

  function closeJob(jobId: string, at: string): boolean {
    const result = db
      .query("update jobs set closed_at = ? where id = ? and closed_at is null")
      .run(at, jobId);

    return result.changes > 0;
  }

  function get(key: string): string | null {
    const row = db
      .query<SettingRow, [string]>(
        'select "value" from settings where "key" = ?',
      )
      .get(key);

    return row?.value ?? null;
  }

  function set(key: string, value: string, at: string): void {
    db.query(
      'insert into settings ("key", "value", updated_at) values (?, ?, ?) on conflict("key") do update set "value" = excluded."value", updated_at = excluded.updated_at',
    ).run(key, value, at);
  }

  return {
    closeJob,
    get,
    jobById,
    jobIdForPosting,
    recordPosting,
    set,
    upsertJob,
  };
}
