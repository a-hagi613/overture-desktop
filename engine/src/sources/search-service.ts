/**
 * The search service: the first 7-day backfill, the 30-minute poll, the change feed and the ATS re-check (`SPEC`
 * §7.1–§7.2, §17).
 *
 * One service owns the whole loop, so the order is fixed and visible: the change feed never closes a job, a re-check
 * is the only thing that does, and every posting that cannot become a job is counted with its reason. The service
 * takes its clock, fetch and source as ports, which is what lets the logic tests run it without a network.
 */

import type { FreehireJobRecord } from "@overture/shared/freehire";
import { timestampOf } from "@overture/shared/freehire";
import { overtureUserAgent } from "@overture/shared/version";

import type { SearchDropCounters, SearchHealth } from "./health.ts";
import {
  readSearchHealth,
  withPollDrops,
  writeSearchHealth,
} from "./health.ts";
import { walkHeadRedirects } from "./http.ts";
import type { JobIdentityOutcome } from "./identity.ts";
import { resolveJobIdentity } from "./identity.ts";
import { jobMatchesPlaces } from "./job-places.ts";
import type { SearchPreferences, SearchProfile } from "./preferences.ts";
import {
  DEFAULT_BACKFILL_DAYS,
  excludedEmployerSet,
  isExcludedEmployer,
  preferencesFor,
  searchQueryFor,
} from "./preferences.ts";
import type { RecheckEntry, RecheckQueue } from "./rechecks.ts";
import { createRecheckQueue } from "./rechecks.ts";
import type { FetchLike, JobChange, JobSource } from "./source.ts";
import type { SourceStore } from "./store.ts";

/** How far back a fresh poll re-reads, so a posting indexed late is not missed. Duplicates are free. */
export const SEARCH_POLL_OVERLAP_MS = 60 * 60_000;

export const SEARCH_PAGE_SIZE = 100;
export const SEARCH_MAX_PAGES = 5;
export const SEARCH_CHANGES_MAX_PAGES = 5;

/**
 * How many postings one page resolves at once. Each resolution follows the posting's own `apply_url` redirects, so
 * this is the slowest part of a poll: one at a time, a 500-posting backfill spends minutes before prep can start
 * (`§7.1`, `§7.2`). The FreeHire page requests keep their own 2-per-second pace; this bounds only the parallel
 * employer reads, so no single page is held open while hundreds of links are checked one by one.
 */
export const SEARCH_IDENTITY_CONCURRENCY = 6;

export const SEARCH_RECHECK_MAX_ATTEMPTS = 3;
export const SEARCH_RECHECK_RETRY_MS = 15 * 60_000;

/**
 * How far back the first change-feed read reaches. FreeHire rejects a `since` more than 30 days old (`400 since is
 * more than 30 days back`) and a fresh install has no stored point to start from, so the window stays a day inside
 * that bound instead of sitting exactly on it.
 */
export const SEARCH_CHANGES_SINCE_MAX_DAYS = 29;

const PROFILE_POLL_KEY = (profileId: string) =>
  `search.profile.${profileId}.last_poll_at`;

/**
 * The exact query a profile last polled, so a changed role, place or exclusion starts a new backfill.
 * @param profileId The search profile id.
 * @returns The settings key.
 */
const PROFILE_QUERY_KEY = (profileId: string) =>
  `search.profile.${profileId}.query`;

const CHANGES_CURSOR_KEY = "search.changes.cursor";
const CHANGES_SINCE_KEY = "search.changes.since";

function isoOf(ms: number): string {
  return new Date(ms).toISOString();
}

/**
 * The stable form of one profile's search, so saving the same preferences again does not reset the poll and a real
 * change does. Order does not matter: a reordered place list is the same query.
 * @param preferences The profile's search.
 * @returns A JSON signature.
 */
function querySignatureOf(preferences: SearchPreferences): string {
  return JSON.stringify({
    backfillDays: preferences.backfillDays,
    categories: [...preferences.categories].toSorted(),
    excludedEmployers: [...preferences.excludedEmployers].toSorted(),
    placeIds: [...preferences.placeIds].toSorted(),
    titleWords: [...preferences.titleWords].toSorted(),
  });
}

function emptyDrops(): SearchDropCounters {
  return {
    closed: 0,
    duplicate: 0,
    excluded_employer: 0,
    identity_failed: 0,
    place_mismatch: 0,
    unsupported_ats: 0,
  };
}

export interface SearchPollReport {
  mode: "backfill" | "fresh";
  profiles: number;
  pages: number;
  found: number;
  kept: number;
  dropped: SearchDropCounters;
  /** True when the page cap stopped the walk before it reached the backfill boundary. */
  truncated: boolean;
  durationMs: number;
  error: string | null;
}

export interface SearchChangesReport {
  available: boolean;
  pages: number;
  changes: number;
  rechecksRequested: number;
  error: string | null;
}

export type RecheckOutcome = "gone" | "alive" | "retry";

export interface SearchRecheckReport {
  checked: number;
  closed: number;
  alive: number;
  retried: number;
  error: string | null;
}

export interface SearchTickReport {
  changes: SearchChangesReport;
  rechecks: SearchRecheckReport;
  poll: SearchPollReport;
}

export interface SearchServiceDeps {
  source: JobSource;
  store: SourceStore;
  profiles: () => readonly SearchProfile[];
  /** The person's exclusions, current employer first. Read per poll so Settings changes apply immediately. */
  excludedEmployers?: (() => readonly string[]) | undefined;
  /** The identity resolver; the default follows the live link. */
  identity?:
    ((job: FreehireJobRecord) => Promise<JobIdentityOutcome>) | undefined;
  /** Called after a verified re-check closes a job, so the state machine can close its application. */
  onJobClosed?: ((jobId: string) => void) | undefined;
  clock?: { now: () => number } | undefined;
  fetchImpl?: FetchLike | undefined;
  baseUrl?: string | undefined;
  pageSize?: number | undefined;
  maxPages?: number | undefined;
  maxChangePages?: number | undefined;
  recheckLimit?: number | undefined;
  /** The re-check queue; default is the settings-backed one. */
  rechecks?: RecheckQueue | undefined;
}

/**
 * The poll, change feed, re-check and their combined tick. A failed page keeps every job already stored and is
 * reported in `error` and Health; the next tick tries again. Nothing here throws on a network failure.
 */
export interface SearchService {
  poll: () => Promise<SearchPollReport>;
  changes: () => Promise<SearchChangesReport>;
  /** Drains the queue: the changes feed's re-checks. */
  rechecks: () => Promise<SearchRecheckReport>;
  /** Re-checks one job on demand, for `engine/src/core/services.ts` and the pre-prepare liveness check (§8). */
  recheckJob: (jobId: string) => Promise<RecheckOutcome>;
  tick: () => Promise<SearchTickReport>;
  health: () => SearchHealth;
}

/**
 * Builds the search service over the engine's ports.
 * @param deps The source, store, profiles and the injectable clock and fetch.
 * @returns The poll, change, re-check and tick operations.
 */
export function createSearchService(deps: SearchServiceDeps): SearchService {
  const clock = deps.clock ?? { now: () => Date.now() };
  const pageSize = deps.pageSize ?? SEARCH_PAGE_SIZE;
  const maxPages = Math.max(1, deps.maxPages ?? SEARCH_MAX_PAGES);

  const maxChangePages = Math.max(
    1,
    deps.maxChangePages ?? SEARCH_CHANGES_MAX_PAGES,
  );

  const recheckLimit = deps.recheckLimit ?? 50;
  const baseUrl = deps.baseUrl ?? "https://freehire.me";

  const queue =
    deps.rechecks ?? createRecheckQueue(deps.store, () => isoOf(clock.now()));

  const identity =
    deps.identity ??
    (async (job: FreehireJobRecord) =>
      await resolveJobIdentity(job, { baseUrl, fetchImpl: deps.fetchImpl }));

  function noteHealth(health: SearchHealth): void {
    writeSearchHealth(
      deps.store,
      { ...health, pendingRechecks: queue.size() },
      isoOf(clock.now()),
    );
  }

  async function processJob(
    job: FreehireJobRecord,
    report: SearchPollReport,
    excluded: ReadonlySet<string>,
    placeIds: readonly string[],
  ): Promise<void> {
    const now = clock.now();

    report.found += 1;

    if (job.closed_at !== null) {
      report.dropped.closed += 1;

      return;
    }

    if (isExcludedEmployer(job, excluded)) {
      report.dropped.excluded_employer += 1;

      return;
    }

    if (!jobMatchesPlaces(job, placeIds)) {
      report.dropped.place_mismatch += 1;

      return;
    }

    const outcome = await identity(job);

    if (outcome.kind === "unsupported_ats") {
      report.dropped.unsupported_ats += 1;

      return;
    }

    if (outcome.kind === "identity_failed") {
      report.dropped.identity_failed += 1;

      return;
    }

    const stored = deps.store.upsertJob({
      applyUrl: outcome.applyUrl,
      companyDomain: outcome.companyDomain,
      companyName: job.company,
      firstSeenAt: isoOf(now),
      identity: outcome.identity,
      place: job.location,
      postedAt: job.posted_at,
      title: job.title,
    });

    deps.store.recordPosting({
      fetchedAt: isoOf(clock.now()),
      id: job.public_slug,
      jobId: stored.id,
      postedAt: job.posted_at,
      raw: JSON.stringify(job),
      sourceSlug: job.source,
    });

    if (stored.created) {
      report.kept += 1;
    } else {
      report.dropped.duplicate += 1;
    }
  }

  /**
   * Resolves and stores one page's postings, a few at a time.
   * @param jobs The page's postings.
   * @param report The poll counters.
   * @param excluded The folded employer exclusions.
   * @param placeIds The profile's saved place ids.
   */
  async function processJobs(
    jobs: readonly FreehireJobRecord[],
    report: SearchPollReport,
    excluded: ReadonlySet<string>,
    placeIds: readonly string[],
  ): Promise<void> {
    let next = 0;

    const worker = async (): Promise<void> => {
      const job = jobs[next];

      if (job === undefined) {
        return;
      }

      next += 1;
      await processJob(job, report, excluded, placeIds);
      await worker();
    };

    await Promise.all(
      Array.from(
        { length: Math.min(SEARCH_IDENTITY_CONCURRENCY, jobs.length) },
        worker,
      ),
    );
  }

  async function pullPages(
    preferences: SearchPreferences,
    report: SearchPollReport,
    pageIndex: number,
    since: number,
    mode: "backfill" | "fresh",
    excluded: ReadonlySet<string>,
  ): Promise<void> {
    if (pageIndex >= maxPages) {
      return;
    }

    const page = await deps.source.search({
      ...searchQueryFor(preferences),
      limit: pageSize,
      offset: pageIndex * pageSize,
    });

    if (page.exhausted) {
      report.truncated = true;

      return;
    }

    report.pages += 1;

    await processJobs(page.jobs, report, excluded, preferences.placeIds);

    const reachedBoundary =
      mode === "fresh" &&
      page.jobs.length > 0 &&
      page.jobs.every((job) => {
        const created = timestampOf(job.created_at);

        return created !== null && created < since;
      });

    const complete = page.jobs.length < pageSize;

    if (reachedBoundary || complete) {
      return;
    }

    if (pageIndex === maxPages - 1) {
      report.truncated = true;

      return;
    }

    await pullPages(preferences, report, pageIndex + 1, since, mode, excluded);
  }

  async function pollProfile(
    profile: SearchProfile,
    preferences: SearchPreferences,
    report: SearchPollReport,
  ): Promise<"backfill" | "fresh"> {
    const key = PROFILE_POLL_KEY(profile.id);
    const signature = querySignatureOf(preferences);
    const lastQuery = deps.store.get(PROFILE_QUERY_KEY(profile.id));
    // A changed query is a new search: it gets its own seven-day backfill instead of the one-hour fresh window.
    const lastPoll = lastQuery === signature ? deps.store.get(key) : null;
    const mode = lastPoll === null ? "backfill" : "fresh";
    const now = clock.now();

    // The boundary stops paging after the first page that is entirely older than `since`; that page is still
    // stored, so a backfill can include a posting a little older than the window.
    const since =
      lastPoll === null
        ? now - preferences.backfillDays * 86_400_000
        : Date.parse(lastPoll) - SEARCH_POLL_OVERLAP_MS;

    const excluded = excludedEmployerSet(preferences.excludedEmployers);

    await pullPages(preferences, report, 0, since, mode, excluded);

    const finishedAt = isoOf(clock.now());

    deps.store.set(key, finishedAt, finishedAt);
    deps.store.set(PROFILE_QUERY_KEY(profile.id), signature, finishedAt);

    return mode;
  }

  async function pollAll(
    profiles: readonly SearchProfile[],
    index: number,
    report: SearchPollReport,
    excluded: readonly string[],
  ): Promise<boolean> {
    const profile = profiles[index];

    if (profile === undefined) {
      return false;
    }

    let backfilled = false;

    try {
      backfilled =
        (await pollProfile(
          profile,
          preferencesFor(
            {
              ...profile,
              backfillDays: profile.backfillDays || DEFAULT_BACKFILL_DAYS,
            },
            excluded,
          ),
          report,
        )) === "backfill";
    } catch (error) {
      report.error = error instanceof Error ? error.message : String(error);
    }

    const laterBackfilled = await pollAll(
      profiles,
      index + 1,
      report,
      excluded,
    );

    return backfilled || laterBackfilled;
  }

  async function poll(): Promise<SearchPollReport> {
    const started = clock.now();

    const report: SearchPollReport = {
      dropped: emptyDrops(),
      durationMs: 0,
      error: null,
      found: 0,
      kept: 0,
      mode: "backfill",
      pages: 0,
      profiles: 0,
      truncated: false,
    };

    const profiles = deps.profiles().filter((profile) => profile.active);
    const excluded = deps.excludedEmployers?.() ?? [];

    report.profiles = profiles.length;

    const backfilled = await pollAll(profiles, 0, report, excluded);

    report.mode = backfilled || profiles.length === 0 ? "backfill" : "fresh";

    report.durationMs = clock.now() - started;

    const health = readSearchHealth(deps.store);

    noteHealth({
      ...withPollDrops(health, report.dropped),
      consecutiveFailures:
        report.error === null ? 0 : health.consecutiveFailures + 1,
      lastError: report.error,
      lastPollAt: isoOf(clock.now()),
      lastPollDurationMs: report.durationMs,
      lastPollFound: report.found,
      lastPollKept: report.kept,
      lastPollMode: report.mode,
      lastPollPages: report.pages,
    });

    return report;
  }

  async function changes(): Promise<SearchChangesReport> {
    const feed = deps.source.changes;

    const report: SearchChangesReport = {
      available: feed !== undefined,
      changes: 0,
      error: null,
      pages: 0,
      rechecksRequested: 0,
    };

    if (feed === undefined) {
      return report;
    }

    function queueRecheck(change: JobChange, nowIso: string): void {
      if (change.kind === "opened") {
        return;
      }

      const jobId = deps.store.jobIdForPosting(change.publicSlug);

      if (jobId === null) {
        return;
      }

      const job = deps.store.jobById(jobId);

      if (job === null) {
        return;
      }

      const queued = queue.request({
        applyUrl: job.applyUrl,
        attempts: 0,
        dueAt: nowIso,
        jobId,
        reason:
          change.kind === "closed" ? "changes_closed" : "changes_reopened",
        requestedAt: nowIso,
      });

      if (queued) {
        report.rechecksRequested += 1;
      }
    }

    const drain = async (
      cursor: string | null,
      since: number | null,
      pageIndex: number,
    ): Promise<void> => {
      if (pageIndex >= maxChangePages) {
        return;
      }

      const page = await feed({ cursor, since });
      const nowIso = isoOf(clock.now());

      report.pages += 1;
      report.changes += page.changes.length;

      for (const change of page.changes) {
        queueRecheck(change, nowIso);
      }

      if (page.nextCursor !== null) {
        deps.store.set(CHANGES_CURSOR_KEY, page.nextCursor, nowIso);
      }

      if (!page.hasMore || page.nextCursor === null) {
        return;
      }

      await drain(page.nextCursor, null, pageIndex + 1);
    };

    try {
      const cursor = deps.store.get(CHANGES_CURSOR_KEY);
      const storedSince = deps.store.get(CHANGES_SINCE_KEY);

      const since =
        cursor === null
          ? Date.parse(
              storedSince ??
                isoOf(clock.now() - SEARCH_CHANGES_SINCE_MAX_DAYS * 86_400_000),
            )
          : null;

      await drain(cursor, since, 0);

      const finishedAt = isoOf(clock.now());

      deps.store.set(CHANGES_SINCE_KEY, finishedAt, finishedAt);
    } catch (error) {
      report.error = error instanceof Error ? error.message : String(error);
    }

    const health = readSearchHealth(deps.store);

    noteHealth({
      ...health,
      lastChangesAt: isoOf(clock.now()),
      lastError: report.error,
    });

    return report;
  }

  async function checkOne(entry: RecheckEntry): Promise<RecheckOutcome> {
    const walk = await walkHeadRedirects(entry.applyUrl, {
      fetchImpl: deps.fetchImpl,
      userAgent: overtureUserAgent(),
    });

    if (!walk.ok) {
      return "retry";
    }

    if (walk.status === 404 || walk.status === 410) {
      const closed = deps.store.closeJob(entry.jobId, isoOf(clock.now()));

      if (closed) {
        deps.onJobClosed?.(entry.jobId);
      }

      queue.finish(entry.jobId);

      return "gone";
    }

    if (walk.status === 403 || walk.status === 429 || walk.status >= 500) {
      return "retry";
    }

    queue.finish(entry.jobId);

    return "alive";
  }

  async function rechecks(): Promise<SearchRecheckReport> {
    const report: SearchRecheckReport = {
      alive: 0,
      checked: 0,
      closed: 0,
      error: null,
      retried: 0,
    };

    const checkAll = async (
      entries: readonly RecheckEntry[],
      index: number,
    ): Promise<void> => {
      const entry = entries[index];

      if (entry === undefined) {
        return;
      }

      report.checked += 1;

      const outcome = await checkOne(entry);

      if (outcome === "gone") {
        report.closed += 1;
      } else if (outcome === "alive") {
        report.alive += 1;
      } else if (entry.attempts + 1 >= SEARCH_RECHECK_MAX_ATTEMPTS) {
        queue.finish(entry.jobId);
        report.retried += 1;
      } else {
        queue.reschedule({
          ...entry,
          attempts: entry.attempts + 1,
          dueAt: isoOf(clock.now() + SEARCH_RECHECK_RETRY_MS),
        });
        report.retried += 1;
      }

      await checkAll(entries, index + 1);
    };

    try {
      await checkAll(queue.due(isoOf(clock.now()), recheckLimit), 0);
    } catch (error) {
      report.error = error instanceof Error ? error.message : String(error);
    }

    const health = readSearchHealth(deps.store);

    noteHealth(health);

    return report;
  }

  async function tick(): Promise<SearchTickReport> {
    const changesReport = await changes();
    const recheckReport = await rechecks();
    const pollReport = await poll();

    return {
      changes: changesReport,
      poll: pollReport,
      rechecks: recheckReport,
    };
  }

  async function recheckJob(jobId: string): Promise<RecheckOutcome> {
    const job = deps.store.jobById(jobId);

    if (job === null) {
      return "retry";
    }

    const nowIso = isoOf(clock.now());

    return await checkOne({
      applyUrl: job.applyUrl,
      attempts: 0,
      dueAt: nowIso,
      jobId,
      reason: "manual",
      requestedAt: nowIso,
    });
  }

  return {
    changes,
    health: () => readSearchHealth(deps.store),
    poll,
    recheckJob,
    rechecks,
    tick,
  };
}
