/**
 * The search package's plug into the engine's core loop (`docs/SPEC.md` §21).
 *
 * `engine/src/core/services.ts` owns the seam: a `poll` the scheduler calls at engine start and every 30 minutes, and
 * a `recheck` for one job. P2's scheduler owns the cadence, so this package never starts a timer of its own; it only
 * does the work one tick asks for. `poll` runs the whole tick (change feed, due re-checks, then the search), which is
 * the order `SPEC` §6 and §7.1 describe.
 */

import type {
  RecheckResult,
  SourcePollResult,
  SourceService,
} from "../core/services.ts";
import type { SearchPollReport, SearchService } from "./search-service.ts";
import { SEARCH_DROP_REASONS } from "./health.ts";

/**
 * How many postings one poll dropped, across every reason.
 * @param report The poll report.
 * @returns The total drop count Health shows as one number.
 */
export function droppedCount(report: SearchPollReport): number {
  let dropped = 0;

  for (const reason of SEARCH_DROP_REASONS) {
    dropped += report.dropped[reason];
  }

  return dropped;
}

/** Where one poll's counters go, so the Health screen moves (`SPEC` §17). */
export interface EngineSourceServiceOptions {
  /**
   * Called once per poll with what it found and dropped. The engine passes `health.recordPoll`, which is what makes
   * `GET /api/v1/health` report a poll time instead of "never polled".
   */
  onPoll?: ((result: SourcePollResult, at: Date) => void) | undefined;
  /** The clock the poll's timestamp comes from; defaults to the system clock. */
  clock?: { now: () => Date } | undefined;
}

/**
 * Adapts the search service to the engine's `SourceService` seam.
 * @param search The search service built over the engine's database and settings.
 * @param options Where the poll's counters go and which clock stamps them.
 * @returns The seam the scheduler calls.
 */
export function createEngineSourceService(
  search: SearchService,
  options: EngineSourceServiceOptions = {},
): SourceService {
  const clock = options.clock ?? { now: () => new Date() };

  return {
    poll: async (): Promise<SourcePollResult> => {
      const report = await search.tick();

      const result: SourcePollResult = {
        dropped: droppedCount(report.poll),
        found: report.poll.found,
      };

      options.onPoll?.(result, clock.now());

      return result;
    },
    recheck: async (jobId: string): Promise<RecheckResult> => {
      const outcome = await search.recheckJob(jobId);

      if (outcome === "gone") {
        return "closed";
      }

      return outcome === "alive" ? "alive" : "unknown";
    },
  };
}
