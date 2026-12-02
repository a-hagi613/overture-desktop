/**
 * The core loop skeleton (`docs/SPEC.md` §4.1, §7.1, §17).
 *
 * The scheduler wakes on an interval, polls the job source at most every 30 minutes, and hands the queue to the
 * submit service. Both services are seams (P3, P9); the scheduler itself owns no state transition, so it can
 * never approve, submit or retry anything on its own.
 */

import type { Clock } from "./clock.ts";
import type {
  EngineServices,
  SourcePollResult,
  SubmitResult,
} from "./services.ts";

/** The 30-minute poll cadence from §7.1. */
export const SOURCE_POLL_INTERVAL_MILLISECONDS = 30 * 60 * 1000;

/** The scheduler's observable surface, used by the engine entry point and by tests. */
export interface Scheduler {
  start: () => void;
  stop: () => void;
  running: () => boolean;
  /** Runs one iteration immediately; safe to call from a test without starting the timer. */
  tick: () => Promise<TickResult>;
  lastTickAt: () => string | null;
  lastPoll: () => SourcePollResult | null;
}

/** What one scheduler iteration did, for Health and the tests. */
export interface TickResult {
  polled: boolean;
  found: number;
  dropped: number;
  submit: SubmitResult | "skipped";
}

/** The collaborators the scheduler needs. */
export interface SchedulerDependencies {
  services: EngineServices;
  clock: Clock;
  /** How often the timer wakes; defaults to one minute. */
  intervalMilliseconds?: number;
}

/**
 * Builds the scheduler.
 * @param dependencies The service seams and clock.
 * @returns The scheduler.
 */
export function createScheduler(
  dependencies: SchedulerDependencies,
): Scheduler {
  const interval = dependencies.intervalMilliseconds ?? 60 * 1000;
  let timer: ReturnType<typeof setInterval> | null = null;
  let inFlight = false;
  let lastPollAt: number | null = null;
  let lastTick: string | null = null;
  let lastPoll: SourcePollResult | null = null;

  const tick = async (): Promise<TickResult> => {
    if (inFlight) {
      return { polled: false, found: 0, dropped: 0, submit: "skipped" };
    }

    inFlight = true;

    try {
      const now = dependencies.clock.now();

      const pollDue =
        lastPollAt === null ||
        now.getTime() - lastPollAt >= SOURCE_POLL_INTERVAL_MILLISECONDS;

      let polled = false;
      let found = 0;
      let dropped = 0;

      if (pollDue) {
        const result = await dependencies.services.sources.poll();

        lastPollAt = now.getTime();
        lastPoll = result;
        polled = true;
        ({ found, dropped } = result);
      }

      const submit = await dependencies.services.submit.runNext();

      lastTick = dependencies.clock.now().toISOString();

      return { polled, found, dropped, submit };
    } finally {
      inFlight = false;
    }
  };

  return {
    start: () => {
      if (timer !== null) {
        return;
      }

      timer = setInterval(() => {
        void tick();
      }, interval);
    },
    stop: () => {
      if (timer !== null) {
        clearInterval(timer);
        timer = null;
      }
    },
    running: () => timer !== null,
    tick,
    lastTickAt: () => lastTick,
    lastPoll: () => lastPoll,
  };
}
