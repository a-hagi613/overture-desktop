import type { Page } from "playwright-core";

/**
 * Human behaviour for the apply browser (`docs/SPEC.md` §10.2): typing 40–90 ms per character with jitter,
 * fields scrolled into view, and 0.5–2 s natural pauses between actions.
 *
 * The pinned Camoufox build (v159.0-beta.43) removed its own `humanize` option, so these helpers are what make
 * the fill look like a person to the board. Every source of randomness is a parameter, so a test can replay an
 * exact rhythm; production uses `Math.random`.
 */

export const TYPING_DELAY_MIN_MS = 40;

export const TYPING_DELAY_MAX_MS = 90;

export const NATURAL_PAUSE_MIN_MS = 500;

export const NATURAL_PAUSE_MAX_MS = 2000;

/** A source of numbers in `[0, 1)`, injected so tests are deterministic. */
export type RandomSource = () => number;

const between = (minimum: number, maximum: number, random: RandomSource) =>
  Math.round(minimum + random() * (maximum - minimum));

/**
 * The delay between two typed characters: 40–90 ms, never a fixed cadence.
 *
 * @param random The random source; defaults to `Math.random`.
 * @returns The delay in milliseconds.
 */
export function humanTypeDelay(random: RandomSource = Math.random) {
  return between(TYPING_DELAY_MIN_MS, TYPING_DELAY_MAX_MS, random);
}

/**
 * The pause between two form actions: 0.5–2 s.
 *
 * @param random The random source; defaults to `Math.random`.
 * @returns The pause in milliseconds.
 */
export function humanPauseMs(random: RandomSource = Math.random) {
  return between(NATURAL_PAUSE_MIN_MS, NATURAL_PAUSE_MAX_MS, random);
}

/**
 * Waits a natural pause on the page, so one field never follows another instantly.
 *
 * @param page The page to wait on.
 * @param random The random source; defaults to `Math.random`.
 */
export async function naturalPause(
  page: Page,
  random: RandomSource = Math.random,
) {
  await page.waitForTimeout(humanPauseMs(random));
}
