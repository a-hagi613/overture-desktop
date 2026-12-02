/**
 * Search Health: the numbers the Health screen shows for the FreeHire poll (`docs/SPEC.md` §17).
 *
 * The counters live in the `settings` row under one key, so they survive a restart without a new migration, and the
 * screen reads one stable shape. A corrupt value falls back to zeroes rather than breaking the engine start.
 */

import { z } from "zod";

import type { SettingsStore } from "./store.ts";

export const SEARCH_HEALTH_KEY = "search.health";

/** Why a posting found by the search did not become a job. Each one is a number Health can show. */
export const SEARCH_DROP_REASONS = [
  "unsupported_ats",
  "identity_failed",
  "excluded_employer",
  "place_mismatch",
  "duplicate",
  "closed",
] as const;

export type SearchDropReason = (typeof SEARCH_DROP_REASONS)[number];

export type SearchDropCounters = Record<SearchDropReason, number>;

const dropCountersSchema = z.object({
  closed: z.number().int().min(0),
  duplicate: z.number().int().min(0),
  excluded_employer: z.number().int().min(0),
  identity_failed: z.number().int().min(0),
  place_mismatch: z.number().int().min(0),
  unsupported_ats: z.number().int().min(0),
});

const searchHealthSchema = z.object({
  consecutiveFailures: z.number().int().min(0),
  lastChangesAt: z.string().nullable(),
  lastError: z.string().nullable(),
  lastPollAt: z.string().nullable(),
  lastPollDurationMs: z.number().min(0).nullable(),
  lastPollFound: z.number().int().min(0),
  lastPollKept: z.number().int().min(0),
  lastPollMode: z.enum(["backfill", "fresh"]).nullable(),
  lastPollPages: z.number().int().min(0),
  lastPollDropped: dropCountersSchema,
  pendingRechecks: z.number().int().min(0),
  totalDropped: dropCountersSchema,
});

export type SearchHealth = z.infer<typeof searchHealthSchema>;

/**
 * The counters a fresh install starts with.
 * @returns Zeroes, with no poll yet.
 */
export function emptySearchHealth(): SearchHealth {
  return {
    consecutiveFailures: 0,
    lastChangesAt: null,
    lastError: null,
    lastPollAt: null,
    lastPollDurationMs: null,
    lastPollDropped: {
      closed: 0,
      duplicate: 0,
      excluded_employer: 0,
      identity_failed: 0,
      place_mismatch: 0,
      unsupported_ats: 0,
    },
    lastPollFound: 0,
    lastPollKept: 0,
    lastPollMode: null,
    lastPollPages: 0,
    pendingRechecks: 0,
    totalDropped: {
      closed: 0,
      duplicate: 0,
      excluded_employer: 0,
      identity_failed: 0,
      place_mismatch: 0,
      unsupported_ats: 0,
    },
  };
}

/**
 * Reads the persisted Health document.
 * @param store The settings row.
 * @returns The counters, or a fresh set when nothing valid is stored.
 */
export function readSearchHealth(store: SettingsStore): SearchHealth {
  const raw = store.get(SEARCH_HEALTH_KEY);

  if (raw === null) {
    return emptySearchHealth();
  }

  let parsed: z.output<typeof searchHealthSchema>;

  try {
    parsed = searchHealthSchema.parse(JSON.parse(raw));
  } catch {
    return emptySearchHealth();
  }

  const empty = emptySearchHealth();

  return {
    ...parsed,
    lastPollDropped: { ...empty.lastPollDropped, ...parsed.lastPollDropped },
    totalDropped: { ...empty.totalDropped, ...parsed.totalDropped },
  };
}

/**
 * Writes the Health document.
 * @param store The settings row.
 * @param health The counters to keep.
 * @param at The write instant.
 */
export function writeSearchHealth(
  store: SettingsStore,
  health: SearchHealth,
  at: string,
): void {
  store.set(SEARCH_HEALTH_KEY, JSON.stringify(health), at);
}

/**
 * Adds one poll's drop counters onto the running total Health also shows.
 * @param health The stored counters.
 * @param dropped The counts from the poll that just finished.
 * @returns The document with both the last poll and the total updated.
 */
export function withPollDrops(
  health: SearchHealth,
  dropped: SearchDropCounters,
): SearchHealth {
  const total = { ...health.totalDropped };

  for (const reason of SEARCH_DROP_REASONS) {
    total[reason] += dropped[reason];
  }

  return { ...health, lastPollDropped: dropped, totalDropped: total };
}
