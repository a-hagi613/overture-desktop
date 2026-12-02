/**
 * One place that turns a rate-limit decision into a response, so every surface answers a refused caller the same
 * way (`429`, `Retry-After`) and no route forgets the check.
 */

import {
  ADMIN_MAX_CALLS,
  ADMIN_WINDOW_MS,
  AI_MAX_CALLS,
  AI_WINDOW_MS,
  AUTH_MAX_ATTEMPTS,
  AUTH_WINDOW_MS,
  QUOTA_MAX_CALLS,
  QUOTA_WINDOW_MS,
} from "./rate-limit.ts";
import type { AccountContext } from "../account-context.ts";

function consume(
  context: AccountContext,
  key: string,
  windowMs: number,
  max: number,
): Response | null {
  const result = context.limiter.consume(key, context.now(), windowMs, max);

  if (result.allowed) {
    return null;
  }

  return Response.json(
    { error: "rate_limited" },
    {
      status: 429,
      headers: {
        "retry-after": String(
          Math.max(1, Math.ceil(result.retryAfterMs / 1000)),
        ),
      },
    },
  );
}

/**
 * Sign-in start, callback and token exchange.
 * @param context The shared route context.
 * @param key The rate-limit bucket key.
 * @returns A 429 response when the limit is spent, else null.
 */
export function admissionRateLimit(
  context: AccountContext,
  key: string,
): Response | null {
  return consume(context, key, AUTH_WINDOW_MS, AUTH_MAX_ATTEMPTS);
}

/**
 * `/v1/ai/*`.
 * @param context The shared route context.
 * @param key The rate-limit bucket key.
 * @returns A 429 response when the limit is spent, else null.
 */
export function aiRateLimit(
  context: AccountContext,
  key: string,
): Response | null {
  return consume(context, key, AI_WINDOW_MS, AI_MAX_CALLS);
}

/**
 * `/v1/quota/*`.
 * @param context The shared route context.
 * @param key The rate-limit bucket key.
 * @returns A 429 response when the limit is spent, else null.
 */
export function quotaRateLimit(
  context: AccountContext,
  key: string,
): Response | null {
  return consume(context, key, QUOTA_WINDOW_MS, QUOTA_MAX_CALLS);
}

/**
 * `/v1/admin/*`.
 * @param context The shared route context.
 * @param key The rate-limit bucket key.
 * @returns A 429 response when the limit is spent, else null.
 */
export function adminRateLimit(
  context: AccountContext,
  key: string,
): Response | null {
  return consume(context, key, ADMIN_WINDOW_MS, ADMIN_MAX_CALLS);
}
