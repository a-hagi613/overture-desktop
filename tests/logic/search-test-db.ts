/**
 * A desktop database with the §14.1 tables search writes, for the logic tests.
 *
 * P2's migrations own the real schema, so this helper writes the same column names by hand and
 * `search-dedupe.test.ts` asserts them against `desktopSchema` — the store and the migration cannot drift without a
 * red test. It stays in `tests/` because it is a test fixture, not engine code.
 */

import { Database } from "bun:sqlite";

const DDL = [
  `create table companies (
    id text primary key,
    domain text not null,
    name text not null
  )`,
  `create unique index companies_domain_unique on companies(domain)`,
  `create table jobs (
    id text primary key,
    ats text not null,
    tenant text not null,
    posting_id text not null,
    apply_url text not null,
    company_id text references companies(id),
    title text not null,
    place text,
    first_seen_at text not null,
    closed_at text
  )`,
  `create unique index jobs_identity_unique on jobs(ats, tenant, posting_id)`,
  `create table postings (
    id text primary key,
    source_slug text not null,
    fetched_at text not null,
    posted_at text,
    raw text not null,
    job_id text references jobs(id)
  )`,
  `create index postings_job_id_index on postings(job_id)`,
  `create table applications (
    id text primary key,
    job_id text not null references jobs(id),
    state text not null,
    state_changed_at text not null,
    score integer,
    approved_at text,
    approved_hash text,
    submitted_at text,
    needs_you_reason text,
    attempt integer not null default 0
  )`,
  `create unique index applications_job_unique on applications(job_id)`,
  `create table settings (
    "key" text primary key,
    "value" text not null,
    updated_at text not null
  )`,
] as const;

/**
 * Opens an in-memory database with exactly the tables search touches.
 * @returns The handle, ready for the store.
 */
export function createSearchDatabase(): Database {
  const db = new Database(":memory:");

  db.run("pragma foreign_keys = on");

  for (const statement of DDL) {
    db.run(statement);
  }

  return db;
}

/**
 * The column names of one table, as SQLite reports them.
 * @param db The database.
 * @param table The table name.
 * @returns The column names, in table order.
 */
export function columnsOf(db: Database, table: string): string[] {
  const rows = db
    .query<{ name: string }, []>(`pragma table_info(${table})`)
    .all();

  return rows.map((row) => row.name);
}
