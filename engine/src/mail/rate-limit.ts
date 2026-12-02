/**
 * A small in-memory limiter for the mailbox connection check (`docs/SPEC.md` §12, §15, §16).
 *
 * The check opens a real IMAP login, so a stuck finger (or a script) must not be able to hammer a provider with
 * password attempts. Three checks a minute is enough for a person fixing a typo, and the engine is a single
 * process on the user's own machine, so an in-memory window is the right store.
 */

/** One limiter's rules and state. */
export interface RateLimiter {
  /** Records one call; false when the window is already full. */
  take: () => boolean;
  /** How long until the oldest call leaves the window, in milliseconds. */
  retryAfterMs: () => number;
}

/**
 * Builds a sliding-window limiter.
 *
 * @param options The limit, the window and an optional clock.
 * @returns The limiter.
 */
export function createRateLimiter(options: {
  limit: number;
  windowMs: number;
  now?: (() => number) | undefined;
}): RateLimiter {
  const now = options.now ?? (() => Date.now());
  const calls: number[] = [];

  const prune = (at: number) => {
    let [oldest] = calls;

    while (oldest !== undefined && at - oldest >= options.windowMs) {
      calls.shift();
      [oldest] = calls;
    }
  };

  return {
    retryAfterMs: () => {
      const at = now();

      prune(at);

      const [oldest] = calls;

      return oldest === undefined
        ? 0
        : Math.max(0, options.windowMs - (at - oldest));
    },
    take: () => {
      const at = now();

      prune(at);

      if (calls.length >= options.limit) {
        return false;
      }

      calls.push(at);

      return true;
    },
  };
}

/** The check's default rules: three per minute. */
export const MAIL_TEST_LIMIT = 3;

export const MAIL_TEST_WINDOW_MS = 60_000;
