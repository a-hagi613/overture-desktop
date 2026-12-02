/**
 * The job source port: what a search, a change feed and one posting lookup look like (`docs/SPEC.md` §7.1).
 *
 * Ported from Overture `0f52307d:src/server/jobs/source.ts`. FreeHire is the only implementation (`SPEC` §7.1), but
 * the pull, the poll and the tests depend on this shape rather than on the wire format, so a source can be swapped in
 * a test without pretending to be FreeHire.
 */

import type { FreehireJobRecord } from "@overture/shared/freehire";
import type { Ats } from "@overture/shared/ats";

/**
 * One search against a job source. Values inside a facet OR together; different facets AND together. Geography is
 * the source's own exception: `countries`, `regions`, `metros` and `cities` widen each other. Work mode is never a
 * filter: FreeHire leaves it blank on most postings, so a saved preference narrows the match, not the request.
 */
export interface JobSearchQuery {
  /** FreeHire category slugs, such as `software_engineering`. Empty means every category. */
  categories?: readonly string[];
  /** ISO-3166-1 alpha-2 country codes, lower case. */
  countries?: readonly string[];
  /** FreeHire region slugs (`eu`, `north_america`, …). */
  regions?: readonly string[];
  /** FreeHire metro names, as its `metros` facet spells them. */
  metros?: readonly string[];
  /** City names as FreeHire spells them. */
  cities?: readonly string[];
  /** Full-text title words, sent as `q` with `q_fields=title`. */
  keywords?: readonly string[];
  /** The `source` facet, one family at a time; defaults to every family this app can fill. */
  families?: readonly Ats[];
  /** The work modes to ask for, used only when the saved places are themselves a remote scope. */
  workModes?: readonly ("remote" | "hybrid" | "onsite")[];
  /** 1–100. */
  limit?: number;
  offset?: number;
}

/** What FreeHire silently dropped from a query, so a broken facet is visible instead of quietly broad. */
export interface IgnoredQueryParts {
  params: readonly string[];
  values: readonly { param: string; values: readonly string[] }[];
}

export interface JobSearchPage {
  jobs: readonly FreehireJobRecord[];
  /** FreeHire's `meta.total`; 0 on an exhausted page, because no request was sent. */
  total: number;
  ignored: IgnoredQueryParts;
  /** True when the offset ceiling stopped the page before any request was sent; read this before `total`. */
  exhausted: boolean;
}

export const JOB_CHANGE_KINDS = ["opened", "closed", "reopened"] as const;

export type JobChangeKind = (typeof JOB_CHANGE_KINDS)[number];

/** One entry of FreeHire's `/jobs/changes` feed. A change is a hint to re-check, never a state change itself. */
export interface JobChange {
  publicSlug: string;
  seq: number;
  kind: JobChangeKind;
  at: number;
}

export interface JobChangePage {
  changes: readonly JobChange[];
  nextCursor: string | null;
  hasMore: boolean;
}

/**
 * The port every job source implements. A source answers searches, the change feed when it has one, and a single
 * posting lookup for the pre-prepare liveness check.
 */
export interface JobSource {
  search: (query: JobSearchQuery) => Promise<JobSearchPage>;
  changes?: (options: {
    cursor?: string | null;
    since?: number | null;
  }) => Promise<JobChangePage>;
  getJob?: (publicSlug: string) => Promise<FreehireJobRecord | null>;
}

/** The one shape an injected fetcher has to satisfy; it keeps tests free of Bun's preconnect helpers. */
export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export class JobSourceError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "JobSourceError";
    this.status = status;
  }
}

/**
 * Whether a failed request is worth retrying: FreeHire's rate limit and any server-side failure.
 * @param status The HTTP status.
 * @returns True for 429 and 5xx.
 */
export function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500;
}
