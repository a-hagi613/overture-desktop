/**
 * Health counters and the `GET /api/v1/health` response (`docs/SPEC.md` §15, §17).
 *
 * The counters are the numbers the Health screen shows: polls, jobs found and dropped with reasons, queue sizes,
 * captcha rate per ATS. They live in memory; the durable record is the `events` table, which the screen reads
 * through the application timeline.
 */

import type { HealthResponse } from "@overture/shared/api";
import type { Ats } from "@overture/shared/ats";

import type { Database } from "bun:sqlite";

import type { Clock } from "../core/clock.ts";
import type { SourcePollResult } from "../core/services.ts";

/** Why a posting was dropped; §7.2 names the first two. */
export type DropReason =
  "unsupported_ats" | "identity_failed" | "duplicate" | "other";

/** The in-memory counters behind the Health screen. */
export interface HealthSnapshot {
  jobsFound: number;
  jobsDropped: number;
  dropsByReason: Readonly<Record<DropReason, number>>;
  captchasByAts: Readonly<Record<string, number>>;
  /** Families whose form asked for a tenant session, so prep stopped without a card (issue #156). */
  signInRequiredByAts: Readonly<Record<string, number>>;
  startedAt: string;
  lastFreehirePollAt: string | null;
}

/** The counter surface P3 and P8 report into. */
export interface HealthService {
  recordPoll: (result: SourcePollResult, at: Date) => void;
  recordDrop: (reason: DropReason) => void;
  recordCaptcha: (ats: Ats) => void;
  /** One job a session-gated family left `discovered` because its form exists only inside a tenant session. */
  recordSignInRequired: (ats: Ats) => void;
  snapshot: () => HealthSnapshot;
  /** Builds the exact `GET /api/v1/health` body. */
  response: (database: Database) => HealthResponse;
}

/**
 * Probes the database for the health response.
 * @param database The raw SQLite handle.
 * @returns `ok`, `locked` (SQLITE_BUSY) or `error`.
 */
export function databaseStatus(database: Database): HealthResponse["database"] {
  try {
    database.query("SELECT 1 AS ok").get();

    return "ok";
  } catch (error) {
    if (error instanceof Error && error.message.includes("locked")) {
      return "locked";
    }

    return "error";
  }
}

/**
 * Builds the health counters.
 * @param options The clock, version and browser state source.
 * @returns The service.
 */
export function createHealthService(options: {
  clock: Clock;
  version: string;
  browserStatus?: () => HealthResponse["browser"];
  /** Why AI work is paused, for the one Health line that says so (`§11.3`, issue #65). */
  aiStatus?: () => NonNullable<HealthResponse["aiStatus"]>;
}): HealthService {
  const dropsByReason: Record<DropReason, number> = {
    unsupported_ats: 0,
    identity_failed: 0,
    duplicate: 0,
    other: 0,
  };

  const captchasByAts: Record<string, number> = {};
  const signInRequiredByAts: Record<string, number> = {};
  const startedAt = options.clock.now().toISOString();
  let jobsFound = 0;
  let jobsDropped = 0;
  let lastFreehirePollAt: string | null = null;

  return {
    recordPoll: (result, at) => {
      jobsFound += result.found;
      jobsDropped += result.dropped;
      lastFreehirePollAt = at.toISOString();
    },
    recordDrop: (reason) => {
      dropsByReason[reason] += 1;
      jobsDropped += 1;
    },
    recordCaptcha: (ats) => {
      captchasByAts[ats] = (captchasByAts[ats] ?? 0) + 1;
    },
    recordSignInRequired: (ats) => {
      signInRequiredByAts[ats] = (signInRequiredByAts[ats] ?? 0) + 1;
    },
    snapshot: () => ({
      jobsFound,
      jobsDropped,
      dropsByReason: { ...dropsByReason },
      captchasByAts: { ...captchasByAts },
      signInRequiredByAts: { ...signInRequiredByAts },
      startedAt,
      lastFreehirePollAt,
    }),
    response: (database) => {
      const now = options.clock.now();
      const status = databaseStatus(database);

      return {
        ok: status === "ok",
        version: options.version,
        uptimeSeconds: Math.max(
          Math.floor((now.getTime() - new Date(startedAt).getTime()) / 1000),
          0,
        ),
        database: status,
        browser: options.browserStatus?.() ?? "closed",
        aiStatus: options.aiStatus?.() ?? "ok",
        lastFreehirePollAt,
      };
    },
  };
}
