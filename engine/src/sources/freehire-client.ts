/**
 * The FreeHire client: search, the change feed and one posting read (`docs/SPEC.md` §7.1).
 *
 * Ported from Overture `0f52307d:src/server/jobs/freehire-source.ts`. The wire format is unchanged — comma-separated
 * facets, `sort=created_at&order=desc`, `limit=100`, offset paging under FreeHire's `offset + limit ≤ 10,000`
 * ceiling, at most two requests a second, and backoff on `429` (`Retry-After`) and `5xx`.
 *
 * Desktop-only additions: the `Overture/<version>` User-Agent, the `source` facet pinned to the families this app
 * can fill, and `source_type=ats,company` so an aggregator's copy of a posting never enters the queue. Requests go
 * from the user's computer; nothing is proxied through the server.
 *
 * Source: FreeHire's published contract, `https://freehire.me/openapi.yaml` (`searchJobs`): `limit` 1–100,
 * `offset + limit` ≤ 10,000, facets are ORed inside one facet and ANDed across facets, geography is one OR-group,
 * `q_fields=title` restricts the text query, and `meta.ignored_params` / `meta.ignored_values` report a dropped
 * filter. The API asks for a User-Agent naming the project, which is why the header exists at all.
 */

import { z } from "zod";

import { ATS_VALUES, freehireSourceFilter } from "@overture/shared/ats";
import {
  FreehireJobPayloadSchema,
  normaliseFreehireJob,
  timestampOf,
} from "@overture/shared/freehire";
import { overtureUserAgent } from "@overture/shared/version";

import type {
  FetchLike,
  JobChange,
  JobChangePage,
  JobSearchPage,
  JobSearchQuery,
  JobSource,
} from "./source.ts";
import type { FreehireJobRecord } from "@overture/shared/freehire";
import { isRetryableStatus, JobSourceError } from "./source.ts";

export const FREEHIRE_DEFAULT_BASE_URL = "https://freehire.me";
export const FREEHIRE_MAX_PAGE_SIZE = 100;
export const FREEHIRE_MAX_OFFSET = 10_000;

/** At most one request starts in this window: FreeHire's paged reads allow two a second. */
export const FREEHIRE_MIN_INTERVAL_MS = 500;

/** The source types worth pulling: an ATS board or an employer's own careers page, never an aggregator copy. */
export const FREEHIRE_SOURCE_TYPES = "ats,company";

const searchResponseSchema = z.object({
  data: z.array(FreehireJobPayloadSchema),
  meta: z
    .object({
      total: z.number(),
      limit: z.number().optional(),
      offset: z.number().optional(),
      ignored_params: z
        .array(z.object({ param: z.string() }).loose())
        .optional(),
      ignored_values: z.record(z.string(), z.array(z.string())).optional(),
    })
    .loose(),
});

const detailResponseSchema = z.object({ data: FreehireJobPayloadSchema });

const changesResponseSchema = z.object({
  data: z.array(
    z
      .object({
        public_slug: z.string().min(1),
        seq: z.number(),
        kind: z.string(),
        at: z.string(),
      })
      .loose(),
  ),
  meta: z
    .object({
      available_since: z.string().optional(),
      has_more: z.boolean(),
      next_cursor: z.string().nullable().optional(),
    })
    .loose(),
});

type JsonValue =
  string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

const jsonValueSchema: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(jsonValueSchema),
    z.record(z.string(), jsonValueSchema),
  ]),
);

export interface FreehireClientOptions {
  baseUrl?: string;
  apiKey?: string;
  clock?: { now: () => number };
  fetchImpl?: FetchLike;
  /** The User-Agent override; production sends `Overture/<version>`. */
  userAgent?: string;
  /** At most one request starts in this window. */
  minIntervalMs?: number;
  sleep?: (ms: number) => Promise<void>;
  maxAttempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  timeoutMs?: number;
}

async function defaultSleep(ms: number): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}

function commaList(values: readonly string[] | undefined): string | undefined {
  return values === undefined || values.length === 0
    ? undefined
    : values.join(",");
}

/**
 * The query string one search sends, and whether the offset ceiling already ended the paging.
 *
 * The offset ceiling is checked before a request: `offset + limit ≤ 10,000` is FreeHire's own bound, and a page
 * beyond it is answered with `exhausted: true` instead of an error or an empty 400.
 * @param query The search to encode.
 * @returns The parameters and whether no request may be sent.
 */
export function searchRequestFor(query: JobSearchQuery) {
  const limit = Math.min(
    Math.max(1, query.limit ?? FREEHIRE_MAX_PAGE_SIZE),
    FREEHIRE_MAX_PAGE_SIZE,
  );

  const offset = Math.max(0, query.offset ?? 0);
  const params = new URLSearchParams();

  if (offset + limit > FREEHIRE_MAX_OFFSET) {
    return { exhausted: true, params };
  }

  const facets = [
    ["category", commaList(query.categories)],
    ["work_mode", commaList(query.workModes)],
    ["countries", commaList(query.countries)],
    ["regions", commaList(query.regions)],
    ["metros", commaList(query.metros)],
    ["cities", commaList(query.cities)],
    ["source", freehireSourceFilter(query.families ?? ATS_VALUES)],
    ["source_type", FREEHIRE_SOURCE_TYPES],
  ] as const;

  for (const [name, value] of facets) {
    if (value !== undefined && value !== "") {
      params.set(name, value);
    }
  }

  if (query.keywords !== undefined && query.keywords.length > 0) {
    params.set("q", query.keywords.join(" "));
    params.set("q_fields", "title");
  }

  params.set("sort", "created_at");
  params.set("order", "desc");
  params.set("limit", String(limit));
  params.set("offset", String(offset));

  return { exhausted: false, params };
}

/** The concrete FreeHire source: unlike the port, both optional reads are always present. */
export interface FreehireJobSource extends JobSource {
  changes: (options: {
    cursor?: string | null;
    since?: number | null;
  }) => Promise<JobChangePage>;
  getJob: (publicSlug: string) => Promise<FreehireJobRecord | null>;
}

/**
 * The FreeHire implementation of the job source port. It owns the wire format and the pace; it never guesses a
 * missing field, so `apply_url` and `work_mode` arrive as null.
 * @param options The endpoint, credentials and pacing; every value has a production default or a test override.
 * @returns The source the pull and the contract tests share.
 */
export function createFreehireJobSource(
  options: FreehireClientOptions = {},
): FreehireJobSource {
  const baseUrl = (options.baseUrl ?? FREEHIRE_DEFAULT_BASE_URL).replace(
    /\/+$/u,
    "",
  );

  const clock = options.clock ?? { now: () => Date.now() };

  const fetchImpl: FetchLike =
    options.fetchImpl ?? (async (url, init) => await fetch(url, init));

  const sleep = options.sleep ?? defaultSleep;
  const minIntervalMs = options.minIntervalMs ?? FREEHIRE_MIN_INTERVAL_MS;
  const maxAttempts = Math.max(1, options.maxAttempts ?? 4);
  const baseDelayMs = options.baseDelayMs ?? 500;
  const maxDelayMs = options.maxDelayMs ?? 30_000;
  const timeoutMs = options.timeoutMs ?? 20_000;
  const userAgent = options.userAgent ?? overtureUserAgent();
  let nextStartAt = 0;

  async function pace(): Promise<void> {
    const now = clock.now();
    const earliest = Math.max(nextStartAt, now);

    nextStartAt = earliest + minIntervalMs;

    if (earliest > now) {
      await sleep(earliest - now);
    }
  }

  function delayFor(attempt: number, retryAfterHeader: string | null): number {
    const retryAfterSeconds =
      retryAfterHeader === null ? Number.NaN : Number(retryAfterHeader);

    if (Number.isFinite(retryAfterSeconds) && retryAfterSeconds >= 0) {
      return Math.min(retryAfterSeconds * 1000, maxDelayMs);
    }

    return Math.min(baseDelayMs * 2 ** attempt, maxDelayMs);
  }

  async function requestJson(
    path: string,
    params: URLSearchParams,
  ): Promise<JsonValue> {
    const query = params.size === 0 ? "" : `?${params.toString()}`;
    const url = `${baseUrl}/api/v1${path}${query}`;

    const attemptRequest = async (attempt: number): Promise<JsonValue> => {
      await pace();

      const headers = new Headers({
        accept: "application/json",
        "user-agent": userAgent,
      });

      if (options.apiKey !== undefined && options.apiKey !== "") {
        headers.set("authorization", `Bearer ${options.apiKey}`);
      }

      let response: Response;

      try {
        response = await fetchImpl(url, {
          headers,
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        if (attempt + 1 >= maxAttempts) {
          throw new JobSourceError(
            0,
            `FreeHire request failed: ${String(error)}`,
          );
        }

        await sleep(delayFor(attempt, null));

        return attemptRequest(attempt + 1);
      }

      if (!response.ok) {
        const { status } = response;

        if (!isRetryableStatus(status) || attempt + 1 >= maxAttempts) {
          throw new JobSourceError(
            status,
            `FreeHire answered HTTP ${String(status)}`,
          );
        }

        await sleep(delayFor(attempt, response.headers.get("retry-after")));

        return attemptRequest(attempt + 1);
      }

      return jsonValueSchema.parse(await response.json());
    };

    return attemptRequest(0);
  }

  async function search(query: JobSearchQuery): Promise<JobSearchPage> {
    const { params, exhausted } = searchRequestFor(query);

    if (exhausted) {
      return {
        exhausted: true,
        ignored: { params: [], values: [] },
        jobs: [],
        total: 0,
      };
    }

    const parsed = searchResponseSchema.parse(
      await requestJson("/jobs/search", params),
    );

    return {
      exhausted: false,
      ignored: {
        params: (parsed.meta.ignored_params ?? []).map((entry) => entry.param),
        values: Object.entries(parsed.meta.ignored_values ?? {}).map(
          ([param, values]) => ({
            param,
            values,
          }),
        ),
      },
      jobs: parsed.data.map(normaliseFreehireJob),
      total: parsed.meta.total,
    };
  }

  async function changes(input: {
    cursor?: string | null;
    since?: number | null;
  }): Promise<JobChangePage> {
    const params = new URLSearchParams({ limit: "100" });

    if (input.cursor !== undefined && input.cursor !== null) {
      params.set("cursor", input.cursor);
    } else if (input.since !== undefined && input.since !== null) {
      params.set("since", new Date(input.since).toISOString());
    }

    const parsed = changesResponseSchema.parse(
      await requestJson("/jobs/changes", params),
    );

    return {
      changes: parsed.data.flatMap((row) => {
        const kind = changeKindOf(row.kind);
        const at = timestampOf(row.at);

        return kind === null || at === null
          ? []
          : [{ at, kind, publicSlug: row.public_slug, seq: row.seq }];
      }),
      hasMore: parsed.meta.has_more,
      nextCursor: parsed.meta.next_cursor ?? null,
    };
  }

  async function getJob(publicSlug: string) {
    try {
      const parsed = detailResponseSchema.parse(
        await requestJson(
          `/jobs/${encodeURIComponent(publicSlug)}`,
          new URLSearchParams(),
        ),
      );

      return normaliseFreehireJob(parsed.data);
    } catch (error) {
      if (error instanceof JobSourceError && error.status === 404) {
        return null;
      }

      throw error;
    }
  }

  return { changes, getJob, search } satisfies FreehireJobSource;
}

/**
 * The one chatty field of a change row, read as the change kind.
 * @param value FreeHire's raw `kind`.
 * @returns The kind, or null for a value this app does not act on.
 */
function changeKindOf(value: string): JobChange["kind"] | null {
  if (value === "closed" || value === "opened" || value === "reopened") {
    return value;
  }

  return null;
}
