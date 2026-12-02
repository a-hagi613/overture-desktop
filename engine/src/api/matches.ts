/**
 * The Matches list read model (`docs/SPEC.md` §9, issue #203).
 *
 * One screen of every open job the engine discovered, joined to the card prepared for it: the employer, title,
 * place, work mode and posted date from the newest posting copy, the ATS family, the stored score with its band
 * and sub-scores, and the card's state (`discovered` while no card exists). Sort, filters and the cursor are all
 * applied in SQL, so a screen costs one page query, one count and one sub-score read — never one query per row.
 *
 * Order (ported from Overture ADR 0045's one sort rule): highest score first with unscored jobs last, newest
 * posting first, or employer A–Z. The job id is the final tie-break, so a cursor never repeats or skips a row.
 */

import { sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { z } from "zod";

import {
  IdSchema,
  MatchesResponseSchema,
  MatchScoreBreakdownSchema,
  MatchStateSchema,
} from "@overture/shared/api";
import type {
  MatchBand,
  MatchRow,
  MatchScoreBreakdown,
  MatchSort,
  MatchState,
  MatchesQuery,
  MatchesResponse,
} from "@overture/shared/api";
import { ATS_BUNDLES, bundleForAts, isAts } from "@overture/shared/ats";

import type { EngineDatabase } from "../db/open.ts";

/** From this score up a match is "Strong" on the Matches table (Overture's band thresholds, unchanged). */
const STRONG_FROM = 85;

/** From this score up (and below strong) a match is "Good". */
const GOOD_FROM = 70;

/** From this score up (and below good) a match is "Possible"; below it the row has no band. */
const POSSIBLE_FROM = 50;

/** How many extra rows the page query asks for, so the route knows whether another screen exists. */
const ONE_MORE = 1;

/** The newest posting copy for a job, so a re-fetch never duplicates the row or the date. */
const LATEST_POSTING_JOIN = sql.raw(`left join postings p on p.id = (
  select p2.id from postings p2 where p2.job_id = j.id
  order by p2.fetched_at desc, p2.id desc limit 1
)`);

/** The tables every screen reads, in one place so the page and the count cannot drift apart. */
const FROM_JOBS = sql`from jobs j
left join applications a on a.job_id = j.id
left join companies c on c.id = j.company_id
${LATEST_POSTING_JOIN}`;

/** The employer name as sorted and shown, falling back to the tenant when the company row is missing. */
const COMPANY_EXPRESSION = sql.raw("coalesce(c.name, j.tenant)");

/** The score as sorted, with unscored jobs below every real score. */
const SCORE_EXPRESSION = sql.raw("coalesce(a.score, -1)");

/** The posted date as sorted, with a job that has no posting copy after every dated one. */
const POSTED_EXPRESSION = sql.raw("coalesce(p.posted_at, '')");

/** A cursor from this engine version; another sort may not reuse it. */
const MatchCursorSchema = z.discriminatedUnion("sort", [
  z.object({
    id: IdSchema,
    sort: z.literal("score"),
    v: z.literal(1),
    value: z.number(),
  }),
  z.object({
    id: IdSchema,
    sort: z.literal("posted"),
    v: z.literal(1),
    value: z.string(),
  }),
  z.object({
    id: IdSchema,
    sort: z.literal("company"),
    v: z.literal(1),
    value: z.string(),
  }),
]);

type MatchCursor = z.output<typeof MatchCursorSchema>;

/** A query the route refuses with a 400 instead of guessing. */
export class MatchesQueryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MatchesQueryError";
  }
}

/** One joined row, before it becomes a `MatchRow`. */
interface MatchRecord {
  application_id: string | null;
  ats: string;
  company: string;
  id: string;
  place: string | null;
  posted_at: string | null;
  score: number | null;
  state: string;
  state_changed_at: string | null;
  title: string;
  work_mode: string | null;
}

/** One stored sub-score event. */
interface BreakdownRecord {
  application_id: string;
  data: string;
}

/** What the list reads. */
export interface MatchesDependencies {
  database: EngineDatabase;
}

/**
 * The band a stored score falls in (`§9`).
 * @param score The stored 0–100 score, or null while unscored.
 * @returns The band, or null when the score is below the visibility floor.
 */
function matchBandOf(score: number | null): MatchBand | null {
  if (score === null || score < POSSIBLE_FROM) {
    return null;
  }

  if (score >= STRONG_FROM) {
    return "strong";
  }

  return score >= GOOD_FROM ? "good" : "possible";
}

function workModeOf(value: string | null): MatchRow["workMode"] {
  return value === "remote" || value === "hybrid" || value === "onsite"
    ? value
    : null;
}

function isoOrNull(value: string | null): string | null {
  if (value === null) {
    return null;
  }

  const at = new Date(value);

  return Number.isNaN(at.getTime()) ? null : at.toISOString();
}

function encodeCursor(cursor: MatchCursor): string {
  return Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");
}

function decodeCursor(text: string, sort: MatchSort): MatchCursor {
  let parsed: unknown;

  try {
    parsed = JSON.parse(Buffer.from(text, "base64url").toString("utf8"));
  } catch {
    throw new MatchesQueryError("the cursor is not valid");
  }

  const cursor = MatchCursorSchema.safeParse(parsed);

  if (!cursor.success) {
    throw new MatchesQueryError("the cursor is not valid");
  }

  if (cursor.data.sort !== sort) {
    throw new MatchesQueryError("the cursor belongs to another sort");
  }

  return cursor.data;
}

function keysetOf(cursor: MatchCursor): SQL {
  if (cursor.sort === "score") {
    return sql`(${SCORE_EXPRESSION} < ${cursor.value} or (${SCORE_EXPRESSION} = ${cursor.value} and j.id > ${cursor.id}))`;
  }

  const expression =
    cursor.sort === "posted" ? POSTED_EXPRESSION : COMPANY_EXPRESSION;

  const comparison = cursor.sort === "posted" ? sql.raw("<") : sql.raw(">");

  return sql`(${expression} ${comparison} ${cursor.value} or (${expression} = ${cursor.value} and j.id > ${cursor.id}))`;
}

function orderOf(sort: MatchSort): SQL {
  if (sort === "posted") {
    return sql`${POSTED_EXPRESSION} desc, j.id asc`;
  }

  if (sort === "company") {
    return sql`${COMPANY_EXPRESSION} asc, j.id asc`;
  }

  return sql`${SCORE_EXPRESSION} desc, j.id asc`;
}

function filtersOf(query: MatchesQuery): SQL[] {
  const conditions: SQL[] = [sql`j.closed_at is null`];

  if (query.family !== undefined) {
    const families: readonly string[] = ATS_BUNDLES[query.family];

    const values = sql.join(
      families.map((family) => sql`${family}`),
      sql`, `,
    );

    conditions.push(sql`j.ats in (${values})`);
  }

  if (query.workMode !== undefined) {
    conditions.push(
      sql`json_extract(p.raw, '$.work_mode') = ${query.workMode}`,
    );
  }

  if (query.minScore !== undefined) {
    conditions.push(sql`${SCORE_EXPRESSION} >= ${query.minScore}`);
  }

  if (query.state !== undefined) {
    conditions.push(sql`coalesce(a.state, 'discovered') = ${query.state}`);
  }

  return conditions;
}

function cursorForRecord(record: MatchRecord, sort: MatchSort): MatchCursor {
  if (sort === "company") {
    return { id: record.id, sort: "company", v: 1, value: record.company };
  }

  if (sort === "posted") {
    return {
      id: record.id,
      sort: "posted",
      v: 1,
      value: record.posted_at ?? "",
    };
  }

  return { id: record.id, sort: "score", v: 1, value: record.score ?? -1 };
}

/**
 * Reads the newest stored sub-scores for one screen's cards.
 *
 * A score is stored as one number on the card; the four sub-scores are recorded beside it when the model
 * answers (`prep.score`), so a row can show the breakdown without a second AI call. An older card has no such
 * event and keeps a null breakdown.
 *
 * @param database The engine database.
 * @param applicationIds The cards on this screen.
 * @returns The newest breakdown per application id.
 */
function breakdownsOf(
  database: EngineDatabase,
  applicationIds: readonly string[],
): Map<string, MatchScoreBreakdown> {
  const breakdowns = new Map<string, MatchScoreBreakdown>();

  if (applicationIds.length === 0) {
    return breakdowns;
  }

  const ids = sql.join(
    applicationIds.map((id) => sql`${id}`),
    sql`, `,
  );

  const rows = database.db.all<BreakdownRecord>(sql`
    select application_id, data from events
    where kind = 'prep.score' and application_id in (${ids})
    order by id desc`);

  for (const row of rows) {
    if (breakdowns.has(row.application_id)) {
      continue;
    }

    try {
      const parsed = MatchScoreBreakdownSchema.safeParse(JSON.parse(row.data));

      if (parsed.success) {
        breakdowns.set(row.application_id, parsed.data);
      }
    } catch {
      // A corrupt event never fails the list; the row simply has no breakdown.
    }
  }

  return breakdowns;
}

function rowOf(
  record: MatchRecord,
  breakdown: MatchScoreBreakdown | undefined,
): MatchRow {
  const { score } = record;

  const state: MatchState =
    record.application_id === null
      ? "discovered"
      : MatchStateSchema.parse(record.state);

  if (!isAts(record.ats)) {
    throw new Error(
      `stored job ${record.id} names the unknown ATS ${record.ats}`,
    );
  }

  return {
    applicationId: record.application_id,
    ats: record.ats,
    band: matchBandOf(score),
    breakdown: breakdown ?? null,
    company: record.company,
    family: bundleForAts(record.ats),
    id: record.id,
    location: record.place,
    postedAt: isoOrNull(record.posted_at),
    score,
    state,
    stateChangedAt: isoOrNull(record.state_changed_at),
    title: record.title,
    workMode: workModeOf(record.work_mode),
  };
}

/**
 * Reads one cursor-paged screen of the Matches table.
 *
 * @param dependencies The engine database.
 * @param query The parsed sort, filters and page size.
 * @returns The screen, its total and the next cursor.
 * @throws {MatchesQueryError} When the cursor is malformed or belongs to another sort.
 */
export function matchesOf(
  dependencies: MatchesDependencies,
  query: MatchesQuery,
): MatchesResponse {
  const cursor =
    query.cursor === undefined ? null : decodeCursor(query.cursor, query.sort);

  const filters = filtersOf(query);

  const pageConditions =
    cursor === null ? filters : [...filters, keysetOf(cursor)];

  const where = sql.join(pageConditions, sql` and `);
  const countCondition = sql.join(filters, sql` and `);

  const records = dependencies.database.db.all<MatchRecord>(sql`
    select
      j.id as id,
      a.id as application_id,
      coalesce(a.state, 'discovered') as state,
      a.score as score,
      a.state_changed_at as state_changed_at,
      ${COMPANY_EXPRESSION} as company,
      j.title as title,
      j.place as place,
      j.ats as ats,
      p.posted_at as posted_at,
      json_extract(p.raw, '$.work_mode') as work_mode
    ${FROM_JOBS}
    where ${where}
    order by ${orderOf(query.sort)}
    limit ${query.limit + ONE_MORE}`);

  const hasMore = records.length > query.limit;
  const pageRecords = hasMore ? records.slice(0, query.limit) : records;

  const total =
    dependencies.database.db.all<{ total: number }>(sql`
      select count(*) as total ${FROM_JOBS} where ${countCondition}`)[0]
      ?.total ?? 0;

  const applicationIds = pageRecords.flatMap((record) =>
    record.application_id === null ? [] : [record.application_id],
  );

  const breakdowns = breakdownsOf(dependencies.database, applicationIds);

  const items = pageRecords.map((record) =>
    rowOf(
      record,
      record.application_id === null
        ? undefined
        : breakdowns.get(record.application_id),
    ),
  );

  const lastRecord = pageRecords.at(-1);

  const nextCursor =
    hasMore && lastRecord !== undefined
      ? encodeCursor(cursorForRecord(lastRecord, query.sort))
      : null;

  return MatchesResponseSchema.parse({
    items,
    nextCursor,
    sort: query.sort,
    total,
  });
}
