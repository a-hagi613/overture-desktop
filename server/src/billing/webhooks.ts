/**
 * Applies verified Stripe events to an account's plan (`docs/SPEC.md` §11.2).
 *
 * Every event id is claimed once in `stripe_events` in the same transaction that changes the plan, so Stripe's
 * at-least-once delivery and an operator's replay both change nothing the second time. The AccountDO is
 * single-threaded, which is what makes the claim atomic.
 */

import { eq } from "drizzle-orm";

import { stripeEvents, users } from "@overture/shared/db/server-schema";
import type { PaidPlanKind } from "@overture/shared/plans";

import type { ServerDb } from "../db.ts";
import {
  applyPlanChange,
  linkStripeCustomer,
  planRecordFor,
  userIdForStripeCustomer,
  userIdForStripeSubscription,
} from "../auth/accounts.ts";
import type { PlanWriter, StoredPlan } from "../auth/accounts.ts";
import { planChangeFor } from "./plans.ts";
import type { PaymentEvent } from "./payments.ts";

const LINKING_EVENTS = new Set([
  "checkout.session.async_payment_succeeded",
  "checkout.session.completed",
  "customer.created",
  "customer.updated",
  "invoice.paid",
  "invoice.payment_failed",
]);

/** What one delivery did, which the webhook route reports for observability without a body. */
export interface WebhookOutcome {
  kind: "processed" | "duplicate" | "ignored";
  userId: string | null;
  plan: PaidPlanKind | null;
  reason: string | null;
}

export interface WebhookService {
  handle: (event: PaymentEvent) => WebhookOutcome;
}

interface Dependencies {
  db: ServerDb;
  now: () => number;
  priceIds: Readonly<Record<PaidPlanKind, string | null>>;
}

function accountExists(db: Pick<ServerDb, "select">, userId: string): boolean {
  return (
    db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, userId))
      .get() !== undefined
  );
}

function recordOf(
  db: PlanWriter,
  event: PaymentEvent,
  nowMs: number,
): StoredPlan | null {
  const { subscriptionId } = event;

  if (subscriptionId === null) {
    return null;
  }

  const userId = userIdForStripeSubscription(db, subscriptionId);

  return userId === null ? null : planRecordFor(db, userId, nowMs);
}

/**
 * Builds the webhook service.
 * @param dependencies The database, clock and configured price ids.
 * @returns The service the webhook route calls with a verified event.
 */
export function createWebhookService(
  dependencies: Dependencies,
): WebhookService {
  return {
    handle: (event) => {
      const { db, now, priceIds } = dependencies;

      return db.transaction((tx): WebhookOutcome => {
        const at = now();

        const claimed = tx
          .insert(stripeEvents)
          .values({
            id: event.id,
            processedAt: null,
            receivedAt: new Date(at).toISOString(),
            type: event.type,
          })
          .onConflictDoNothing()
          .returning({ id: stripeEvents.id })
          .all();

        if (claimed.length === 0) {
          return { kind: "duplicate", plan: null, reason: null, userId: null };
        }

        const stored = recordOf(tx, event, at);

        const userId =
          event.userId ??
          stored?.userId ??
          (event.customerId === null
            ? null
            : userIdForStripeCustomer(tx, event.customerId));

        if (userId === null || !accountExists(tx, userId)) {
          tx.update(stripeEvents)
            .set({ processedAt: new Date(at).toISOString() })
            .where(eq(stripeEvents.id, event.id))
            .run();

          return {
            kind: "ignored",
            plan: null,
            reason: "unknown_user",
            userId: null,
          };
        }

        if (LINKING_EVENTS.has(event.type) && event.customerId !== null) {
          linkStripeCustomer(tx, {
            nowMs: at,
            stripeCustomerId: event.customerId,
            userId,
          });
        }

        const current = planRecordFor(tx, userId, at);

        if (current?.assignedBy === "admin") {
          tx.update(stripeEvents)
            .set({ processedAt: new Date(at).toISOString() })
            .where(eq(stripeEvents.id, event.id))
            .run();

          return {
            kind: "ignored",
            plan: null,
            reason: "admin_locked",
            userId,
          };
        }

        const change = planChangeFor(current, event, priceIds, at);

        if (change === null) {
          tx.update(stripeEvents)
            .set({ processedAt: new Date(at).toISOString() })
            .where(eq(stripeEvents.id, event.id))
            .run();

          return { kind: "ignored", plan: null, reason: "no_change", userId };
        }

        applyPlanChange(tx, userId, change, at);

        tx.update(stripeEvents)
          .set({ processedAt: new Date(at).toISOString() })
          .where(eq(stripeEvents.id, event.id))
          .run();

        return {
          kind: "processed",
          plan:
            change.kind === "week" || change.kind === "month"
              ? change.kind
              : null,
          reason: null,
          userId,
        };
      });
    },
  };
}
