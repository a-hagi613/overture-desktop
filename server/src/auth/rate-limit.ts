/**
 * Fixed-window rate limits for the auth, quota and AI routes (`docs/SPEC.md` §16).
 *
 * The counters live in the AccountDO's memory: they are an abuse brake, not account data, so nothing is added to
 * the eight §14.2 tables. A Durable Object restart clears them, which is acceptable for a second line of defence
 * behind Cloudflare's edge limits.
 */

export interface RateLimitResult {
  allowed: boolean;
  /** How long until the window resets, when the request was refused. */
  retryAfterMs: number;
}

export interface RateLimiter {
  consume: (
    key: string,
    nowMs: number,
    windowMs: number,
    max: number,
  ) => RateLimitResult;
  /** Test and diagnostics helper: how many buckets are tracked right now. */
  size: () => number;
}

interface Bucket {
  count: number;
  resetAt: number;
}

const MAX_BUCKETS = 10_000;

/**
 * Creates one limiter. Every Durable Object instance owns exactly one.
 * @returns The limiter.
 */
export function createRateLimiter(): RateLimiter {
  const buckets = new Map<string, Bucket>();

  function prune(nowMs: number): void {
    if (buckets.size < MAX_BUCKETS) {
      return;
    }

    for (const [key, bucket] of buckets) {
      if (bucket.resetAt <= nowMs) {
        buckets.delete(key);
      }
    }
  }

  return {
    consume(key, nowMs, windowMs, max) {
      prune(nowMs);

      const bucket = buckets.get(key);

      if (bucket === undefined || bucket.resetAt <= nowMs) {
        buckets.set(key, { count: 1, resetAt: nowMs + windowMs });

        return { allowed: true, retryAfterMs: 0 };
      }

      if (bucket.count >= max) {
        return { allowed: false, retryAfterMs: bucket.resetAt - nowMs };
      }

      bucket.count += 1;

      return { allowed: true, retryAfterMs: 0 };
    },
    size() {
      return buckets.size;
    },
  };
}

/** Auth routes: ten attempts per address every ten minutes. */
export const AUTH_WINDOW_MS = 10 * 60 * 1000;
export const AUTH_MAX_ATTEMPTS = 10;

/** AI routes: sixty calls per account per minute. */
export const AI_WINDOW_MS = 60 * 1000;
export const AI_MAX_CALLS = 60;

/** Quota routes: generous, because the engine claims once per submit. */
export const QUOTA_WINDOW_MS = 60 * 1000;
export const QUOTA_MAX_CALLS = 120;

/** Admin routes: the CLI is called by hand, never in a loop. */
export const ADMIN_WINDOW_MS = 60 * 1000;
export const ADMIN_MAX_CALLS = 60;
