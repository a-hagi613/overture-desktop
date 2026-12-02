/**
 * Checkout idempotency (`docs/SPEC.md` §11.2), ported from Overture's `src/server/billing/checkout.ts`.
 *
 * A double click inside one ten-minute bucket is the same Stripe request, so Stripe returns the session it
 * already created instead of charging twice. The key is a hash of the account, the plan and the bucket, never a
 * secret.
 */

import { sha256Hex } from "../crypto.ts";
import type { PaidPlanKind } from "@overture/shared/plans";

/** One Checkout session per user and plan per ten minutes. */
export const CHECKOUT_BUCKET_MS = 10 * 60_000;

/**
 * The Stripe idempotency key for one Checkout attempt.
 * @param userId The account buying the plan.
 * @param plan The plan being bought.
 * @param nowMs The current instant.
 * @returns A stable key for the bucket.
 */
export async function checkoutIdempotencyKey(
  userId: string,
  plan: PaidPlanKind,
  nowMs: number,
): Promise<string> {
  const bucket = Math.floor(nowMs / CHECKOUT_BUCKET_MS);

  return `checkout:${await sha256Hex(`${userId}:${plan}:${String(bucket)}`)}`;
}
