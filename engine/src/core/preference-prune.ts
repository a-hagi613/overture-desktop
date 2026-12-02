/**
 * Drops stored work that no longer matches the saved preferences (`docs/SPEC.md` §7).
 *
 * Preferences are the FreeHire query, so when a person changes their roles, places or excluded employers, the jobs
 * and cards the old query produced must stop appearing. The poll already narrows *new* postings with
 * `jobMatchesPlaces`; this is the other half: the next save re-reads every stored posting against the new query and
 * removes the jobs, postings and pre-submit applications that fail it.
 *
 * Nothing a person has approved leaves this path. `discovered`, `ready` and `needs_you` are the only application
 * states that can be dropped; approved, queued, filling, verifying, submitting, submitted, confirmed,
 * `maybe_submitted`, rejected and closed rows are left alone. The job, its postings and its dependent rows are
 * deleted in one transaction, so a crash cannot leave an answer or event without its application.
 */

import type { FreehireJobRecord } from "@overture/shared/freehire";
import {
  FreehireJobPayloadSchema,
  normaliseFreehireJob,
} from "@overture/shared/freehire";

import type { EngineDatabase } from "../db/open.ts";
import { jobMatchesPlaces } from "../sources/job-places.ts";
import type {
  SearchPreferences,
  SearchProfile,
} from "../sources/preferences.ts";
import {
  excludedEmployerSet,
  isExcludedEmployer,
  preferencesFor,
} from "../sources/preferences.ts";

/** The application states a preference change may drop: none of them has been approved by the person. */
export const PRUNABLE_APPLICATION_STATES = [
  "discovered",
  "ready",
  "needs_you",
] as const;

const PRUNABLE = new Set<string>(PRUNABLE_APPLICATION_STATES);

/** What one prune removed, for the log and the tests. */
export interface PreferencePruneReport {
  jobsRemoved: number;
  applicationsRemoved: number;
}

export interface PreferencePruneDependencies {
  database: EngineDatabase;
  profiles: readonly SearchProfile[];
}

/**
 * Whether one stored FreeHire posting satisfies a profile's roles and places.
 *
 * The category and title words mirror the FreeHire request (`category` AND `q` on the title). A posting FreeHire did
 * not classify is kept rather than guessed away: without a category the only safe answer is "cannot tell", and
 * dropping it would hide a job the new query may still return. Exclusions and places are exact.
 * @param job The stored posting.
 * @param preferences One profile's search.
 * @returns True when the posting belongs in the new search.
 */
export function postingMatchesPreferences(
  job: FreehireJobRecord,
  preferences: SearchPreferences,
): boolean {
  if (
    isExcludedEmployer(job, excludedEmployerSet(preferences.excludedEmployers))
  ) {
    return false;
  }

  if (!jobMatchesPlaces(job, preferences.placeIds)) {
    return false;
  }

  const category = job.enrichment?.category ?? null;
  const categories = new Set<string>(preferences.categories);

  if (categories.size > 0 && category !== null && !categories.has(category)) {
    return false;
  }

  const title = job.title.toLowerCase();

  return preferences.titleWords.every((word) =>
    title.includes(word.toLowerCase()),
  );
}

/**
 * Reads one stored posting's raw FreeHire JSON.
 * @param raw The `postings.raw` value.
 * @returns The record, or null when the value is missing or unreadable.
 */
function readPosting(raw: string): FreehireJobRecord | null {
  try {
    const parsed = FreehireJobPayloadSchema.safeParse(JSON.parse(raw));

    return parsed.success ? normaliseFreehireJob(parsed.data) : null;
  } catch (error) {
    if (error instanceof SyntaxError) {
      return null;
    }

    throw error;
  }
}

interface StoredRow {
  job_id: string;
  application_id: string | null;
  state: string | null;
  raw: string | null;
}

/**
 * Removes stored jobs, postings and pre-submit applications that no saved profile matches any more.
 *
 * With no active profile the prune is a no-op: an unfinished onboarding must never wipe the database. A job whose
 * postings are all unreadable is kept, because there is nothing to compare.
 * @param dependencies The database and the saved profiles.
 * @returns How many jobs and applications were removed.
 */
export function pruneUnmatchedJobs(
  dependencies: PreferencePruneDependencies,
): PreferencePruneReport {
  const active = dependencies.profiles.filter((profile) => profile.active);

  if (active.length === 0) {
    return { applicationsRemoved: 0, jobsRemoved: 0 };
  }

  const preferences = active.map((profile) => preferencesFor(profile));

  const rows = dependencies.database.sqlite
    .query<StoredRow, []>(
      `select j.id as job_id, a.id as application_id, a.state as state, p.raw as raw
         from jobs j
         left join applications a on a.job_id = j.id
         left join postings p on p.job_id = j.id
        where j.closed_at is null`,
    )
    .all();

  const byJob = new Map<
    string,
    { applicationId: string | null; state: string | null; raws: string[] }
  >();

  for (const row of rows) {
    const candidate = byJob.get(row.job_id) ?? {
      applicationId: row.application_id,
      raws: [],
      state: row.state,
    };

    if (row.raw !== null) {
      candidate.raws.push(row.raw);
    }

    byJob.set(row.job_id, candidate);
  }

  const removable: {
    applicationId: string | null;
    jobId: string;
  }[] = [];

  for (const [jobId, candidate] of byJob) {
    const postings = candidate.raws.flatMap((raw) => readPosting(raw) ?? []);

    if (postings.length === 0) {
      continue;
    }

    const matches = postings.some((job) =>
      preferences.some((search) => postingMatchesPreferences(job, search)),
    );

    if (matches) {
      continue;
    }

    if (
      candidate.applicationId !== null &&
      !PRUNABLE.has(candidate.state ?? "")
    ) {
      continue;
    }

    removable.push({ applicationId: candidate.applicationId, jobId });
  }

  if (removable.length === 0) {
    return { applicationsRemoved: 0, jobsRemoved: 0 };
  }

  const remove = dependencies.database.sqlite.transaction(() => {
    for (const entry of removable) {
      if (entry.applicationId !== null) {
        for (const table of [
          "events",
          "application_answers",
          "documents",
          "artifacts",
        ]) {
          dependencies.database.sqlite
            .query(`delete from ${table} where application_id = ?`)
            .run(entry.applicationId);
        }

        dependencies.database.sqlite
          .query("delete from applications where id = ?")
          .run(entry.applicationId);
      }

      dependencies.database.sqlite
        .query("delete from postings where job_id = ?")
        .run(entry.jobId);
      dependencies.database.sqlite
        .query("delete from jobs where id = ?")
        .run(entry.jobId);
    }
  });

  remove();

  return {
    applicationsRemoved: removable.filter(
      (entry) => entry.applicationId !== null,
    ).length,
    jobsRemoved: removable.length,
  };
}
