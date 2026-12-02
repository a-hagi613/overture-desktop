/**
 * The one clock the engine reads (`docs/SPEC.md` §6, §10.1, §17).
 *
 * Tests inject a fixed clock so pacing day boundaries and timestamps are reproducible; production uses the
 * system clock. Every timestamp the engine writes is an ISO-8601 UTC string.
 */

/** The clock interface every engine service depends on. */
export interface Clock {
  /** The current instant. */
  now: () => Date;
}

/** The production clock. */
export const systemClock: Clock = {
  now: () => new Date(),
};

/**
 * A clock that always returns the same instant.
 * @param instant The instant to return.
 * @returns The fixed clock.
 */
export function fixedClock(instant: Date): Clock {
  return { now: () => new Date(instant) };
}

/**
 * Formats an instant the way every engine table stores it.
 * @param at The instant.
 * @returns The ISO-8601 UTC string.
 */
export function toIsoString(at: Date): string {
  return at.toISOString();
}
