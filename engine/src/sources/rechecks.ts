/**
 * The re-check queue (`docs/SPEC.md` §6, §7.1).
 *
 * FreeHire's `/jobs/changes` feed says a *copy* closed, not that the job is gone, so a change never closes anything.
 * It only puts the job in this queue, and the engine then asks the employer's own ATS page whether the posting is
 * still there. A job is closed only on a positive "gone" answer from that page; a timeout or a 403 leaves it open and
 * tries again later.
 *
 * The queue is one bounded JSON list in the `settings` row, so it survives restarts without a new migration (P2's
 * table set is fixed by §14.1) and a person who leaves the app closed for a week still sees the same re-checks when
 * it comes back.
 */

import { z } from "zod";

import type { SettingsStore } from "./store.ts";

export const RECHECK_QUEUE_KEY = "search.rechecks";

/** The queue is capped so a long absence cannot grow the settings row without bound. */
export const RECHECK_QUEUE_LIMIT = 500;

export const RECHECK_REASONS = [
  "changes_closed",
  "changes_reopened",
  "manual",
] as const;

export type RecheckReason = (typeof RECHECK_REASONS)[number];

export interface RecheckEntry {
  jobId: string;
  applyUrl: string;
  requestedAt: string;
  /** When the next attempt is due; ISO-8601 UTC, so string order is time order. */
  dueAt: string;
  attempts: number;
  reason: RecheckReason;
}

const recheckEntrySchema = z.object({
  applyUrl: z.string().min(1),
  attempts: z.number().int().min(0),
  dueAt: z.string().min(1),
  jobId: z.string().min(1),
  reason: z.enum(RECHECK_REASONS),
  requestedAt: z.string().min(1),
});

const queueSchema = z.array(recheckEntrySchema);

export interface RecheckQueue {
  /** Queues a re-check unless the job is already waiting; false means it was already queued or full. */
  request: (entry: RecheckEntry) => boolean;
  /** The entries due at `at`, oldest due first. */
  due: (at: string, limit: number) => readonly RecheckEntry[];
  /** Removes a settled entry. */
  finish: (jobId: string) => void;
  /** Moves an entry to a later attempt. */
  reschedule: (entry: RecheckEntry) => void;
  /** How many entries are waiting. */
  size: () => number;
}

function readQueue(store: SettingsStore): RecheckEntry[] {
  const raw = store.get(RECHECK_QUEUE_KEY);

  if (raw === null) {
    return [];
  }

  try {
    return [...queueSchema.parse(JSON.parse(raw))];
  } catch {
    return [];
  }
}

/**
 * Opens the queue over a settings store.
 * @param store The settings row.
 * @param at A clock for the queue's own writes.
 * @param limit The queue cap.
 * @returns The queue operations.
 */
export function createRecheckQueue(
  store: SettingsStore,
  at: () => string,
  limit: number = RECHECK_QUEUE_LIMIT,
): RecheckQueue {
  function write(entries: readonly RecheckEntry[]): void {
    store.set(RECHECK_QUEUE_KEY, JSON.stringify(entries), at());
  }

  return {
    due(dueAt, max) {
      return readQueue(store)
        .filter((entry) => entry.dueAt <= dueAt)
        .toSorted((left, right) => left.dueAt.localeCompare(right.dueAt))
        .slice(0, Math.max(0, max));
    },
    finish(jobId) {
      write(readQueue(store).filter((entry) => entry.jobId !== jobId));
    },
    request(entry) {
      const entries = readQueue(store);

      if (
        entries.length >= limit ||
        entries.some((candidate) => candidate.jobId === entry.jobId)
      ) {
        return false;
      }

      write([...entries, entry]);

      return true;
    },
    reschedule(entry) {
      write(
        readQueue(store).map((candidate) =>
          candidate.jobId === entry.jobId ? entry : candidate,
        ),
      );
    },
    size() {
      return readQueue(store).length;
    },
  };
}
