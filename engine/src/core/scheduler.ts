/**
 * The core loop skeleton (`docs/SPEC.md` §4.1, §6, §7.1, §8, §17).
 *
 * The scheduler wakes on an interval, polls the job source at most every 30 minutes, prepares the discovered jobs
 * that poll produced, and hands the queue to the submit service. Every step is a seam (P3, P4, P9); the scheduler
 * itself owns no state transition, so it can never approve, submit or retry anything on its own.
 */

import type { Clock } from "./clock.ts";
import type {
  EngineServices,
  SourcePollResult,
  SubmitResult,
} from "./services.ts";

/** The 30-minute poll cadence from §7.1. */
export const SOURCE_POLL_INTERVAL_MILLISECONDS = 30 * 60 * 1000;

/**
 * How many discovered jobs one wake prepares. Each one reads a live form and may call the model, so the loop takes a
 * few at a time and leaves the rest for the next wake instead of holding the poll open for minutes.
 */
export const PREP_ATTEMPTS_PER_TICK = 5;

/** The scheduler's observable surface, used by the engine entry point and by tests. */
export interface Scheduler {
  start: () => void;
  stop: () => void;
  running: () => boolean;
  /** Runs one iteration immediately; safe to call from a test without starting the timer. */
  tick: (options?: TickOptions) => Promise<TickResult>;
  lastTickAt: () => string | null;
  lastPoll: () => SourcePollResult | null;
}

/** What one wake may be told to do beyond the clock's own cadence. */
export interface TickOptions {
  /** Poll even when the 30-minute cadence has not elapsed; the onboarding Start action asks for this. */
  forcePoll?: boolean;
}

/** What one scheduler iteration did, for Health and the tests. */
export interface TickResult {
  polled: boolean;
  found: number;
  dropped: number;
  /** How many jobs this wake claimed and prepared. */
  prepared: number;
  /** How many ready cards an earlier failed scoring call left unscored and this wake graded. */
  rescored: number;
  submit: SubmitResult | "skipped";
}

/** The collaborators the scheduler needs. */
export interface SchedulerDependencies {
  services: EngineServices;
  clock: Clock;
  /** How often the timer wakes; defaults to one minute. */
  intervalMilliseconds?: number;
  /**
   * Drops stored work the current preferences no longer match, just before a poll. The engine passes the
   * preference prune; a test may omit it.
   */
  prune?: (() => void) | undefined;
  /**
   * Called when one wake's preparation fails. The application keeps its state, so the next wake tries again; the
   * engine passes its logger, and nothing here throws into the timer.
   */
  onError?: ((error: Error) => void) | undefined;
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
  let forcedAgain = false;
  let lastPollAt: number | null = null;
  let lastTick: string | null = null;
  let lastPoll: SourcePollResult | null = null;

  /**
   * Turns the jobs a poll stored into cards, one application at a time (`§8`).
   * @param attempt How many jobs this wake has already asked for.
   * @param prepared How many cards this wake produced so far.
   * @returns How many jobs were claimed and prepared.
   */
  const prepareDiscovered = async (
    attempt = 0,
    prepared = 0,
  ): Promise<number> => {
    if (attempt >= PREP_ATTEMPTS_PER_TICK) {
      return prepared;
    }

    let result: Awaited<ReturnType<EngineServices["prep"]["prepareNext"]>>;

    try {
      result = await dependencies.services.prep.prepareNext();
    } catch (error) {
      // One failed card must not stop the timer or the next job: the application keeps what it has and the next
      // wake picks it up again.
      dependencies.onError?.(
        error instanceof Error ? error : new Error(String(error)),
      );

      return prepared;
    }

    if (result === "skipped") {
      return prepared;
    }

    return await prepareDiscovered(attempt + 1, prepared + 1);
  };

  const tick = async (options: TickOptions = {}): Promise<TickResult> => {
    if (inFlight) {
      if (options.forcePoll === true) {
        forcedAgain = true;
      }

      return {
        dropped: 0,
        found: 0,
        polled: false,
        prepared: 0,
        rescored: 0,
        submit: "skipped",
      };
    }

    inFlight = true;

    try {
      const now = dependencies.clock.now();

      const pollDue =
        options.forcePoll === true ||
        lastPollAt === null ||
        now.getTime() - lastPollAt >= SOURCE_POLL_INTERVAL_MILLISECONDS;

      let polled = false;
      let found = 0;
      let dropped = 0;

      if (pollDue) {
        dependencies.prune?.();

        const result = await dependencies.services.sources.poll();

        lastPollAt = now.getTime();
        lastPoll = result;
        polled = true;
        ({ found, dropped } = result);
      }

      const prepared = await prepareDiscovered();
      const rescored = await dependencies.services.prep.scoreUnscored();
      const submit = await dependencies.services.submit.runNext();

      lastTick = dependencies.clock.now().toISOString();

      return { dropped, found, polled, prepared, rescored, submit };
    } finally {
      inFlight = false;

      if (forcedAgain) {
        forcedAgain = false;
        void tick({ forcePoll: true });
      }
    }
  };

  return {
    start: () => {
      if (timer !== null) {
        return;
      }

      // §7.1: the first search runs at engine start, not one interval later.
      void tick();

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
