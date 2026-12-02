/**
 * The plan arithmetic a Stripe event changes (`docs/SPEC.md` §11.2).
 *
 * Stripe sells the `week` and `month` plans named in `shared/src/plans.ts`; the prices it charges live in
 * Stripe and are named here only by the configured price ids. Every function is pure so the precedence rules
 * (an admin assignment wins, an old event never regresses a newer one, a cancelled subscription returns to the
 * trial) are tested without a database or a network.
 */

import { planLimits } from "@overture/shared/plans";
import type { PaidPlanKind, PlanKind } from "@overture/shared/plans";

import type { PaymentEvent } from "./payments.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The plan a configured Stripe price sells, or null for a price this deployment does not know.
 * @param priceId The price id on the event.
 * @param priceIds The configured price ids.
 * @returns The paid plan, or null.
 */
export function planForPriceId(
  priceId: string | null,
  priceIds: Readonly<Record<PaidPlanKind, string | null>>,
): PaidPlanKind | null {
  if (priceId === null) {
    return null;
  }

  for (const plan of ["week", "month"] as const) {
    if (priceIds[plan] !== null && priceIds[plan] === priceId) {
      return plan;
    }
  }

  return null;
}

/**
 * The end of a paid period when the event does not name one.
 * @param plan The paid plan.
 * @param startsAtMs The period's start.
 * @returns The period's end.
 */
export function periodEndFor(plan: PaidPlanKind, startsAtMs: number): number {
  const days = planLimits(plan).periodDays ?? 0;

  return startsAtMs + days * DAY_MS;
}

/** The part of a `plans` row billing reads and writes. */
export interface PlanState {
  kind: PlanKind;
  assignedBy: string;
  periodEndMs: number | null;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  stripeStatus: string | null;
  cancelAtPeriodEnd: boolean;
  stripeEventAt: number | null;
}

/** The state after one signed event, or null when the event changes no plan. */
export interface PlanChange {
  kind: PlanKind;
  periodEndMs: number | null;
  stripeSubscriptionId: string | null;
  stripeStatus: string | null;
  cancelAtPeriodEnd: boolean;
  stripeEventAt: number;
}

const SUBSCRIPTION_EVENTS = new Set([
  "customer.subscription.created",
  "customer.subscription.deleted",
  "customer.subscription.updated",
]);

const PAID_STATUSES = new Set(["active", "trialing", "past_due"]);

const ENDED_STATUSES = new Set(["canceled", "incomplete_expired"]);

/**
 * The plan an event asks for, from its price id first and its metadata second.
 * @param event The parsed event.
 * @param priceIds The configured price ids.
 * @returns The paid plan, or null when the event names none.
 */
export function paidPlanFor(
  event: PaymentEvent,
  priceIds: Readonly<Record<PaidPlanKind, string | null>>,
): PaidPlanKind | null {
  return planForPriceId(event.priceId, priceIds) ?? event.plan;
}

/**
 * Whether an event should leave the stored plan alone.
 *
 * An admin assignment always wins (`§11.4`). A subscription event Stripe created before the newest applied event
 * is a stale delivery and never regresses the plan. An event that names no user is handled by the caller.
 * @param current The stored plan.
 * @param event The parsed event.
 * @returns Why the event is ignored, or null when it may apply.
 */
export function ignoreReason(
  current: PlanState,
  event: PaymentEvent,
): "admin_locked" | "stale" | null {
  if (current.assignedBy === "admin") {
    return "admin_locked";
  }

  if (
    SUBSCRIPTION_EVENTS.has(event.type) &&
    event.eventCreatedAtMs !== null &&
    current.stripeEventAt !== null &&
    event.eventCreatedAtMs < current.stripeEventAt
  ) {
    return "stale";
  }

  return null;
}

/**
 * The plan row one event produces.
 *
 * `invoice.paid` grants the paid plan named by the invoice and extends the period. A subscription event records
 * its status: a cancelled or expired subscription falls back to the trial, while an active one keeps its plan and
 * period. An event that names no plan for an account already on a paid plan keeps that plan, so a metadata-poor
 * `checkout.session.completed` never downgrades anyone.
 * @param current The stored plan, or null when the account has none yet.
 * @param event The parsed event.
 * @param priceIds The configured price ids.
 * @param nowMs The current instant.
 * @returns The change to write, or null when nothing changes.
 */
export function planChangeFor(
  current: PlanState | null,
  event: PaymentEvent,
  priceIds: Readonly<Record<PaidPlanKind, string | null>>,
  nowMs: number,
): PlanChange | null {
  const ignore = current === null ? null : ignoreReason(current, event);

  if (ignore !== null) {
    return null;
  }

  const named = paidPlanFor(event, priceIds);
  const eventAt = event.eventCreatedAtMs ?? nowMs;

  if (SUBSCRIPTION_EVENTS.has(event.type)) {
    const status = event.subscriptionStatus;

    if (status !== null && ENDED_STATUSES.has(status)) {
      return {
        cancelAtPeriodEnd: false,
        kind: "trial",
        periodEndMs: null,
        stripeEventAt: eventAt,
        stripeStatus: status,
        stripeSubscriptionId: null,
      };
    }

    if (status !== null && !PAID_STATUSES.has(status)) {
      return null;
    }

    let kind: PlanKind | null = named;

    if (kind === null && current !== null) {
      ({ kind } = current);
    }

    if (kind === null || kind === "trial" || kind === "owner") {
      return null;
    }

    const startsAt = event.periodStartMs ?? current?.periodEndMs ?? nowMs;

    const periodEndMs =
      event.periodEndMs ?? current?.periodEndMs ?? periodEndFor(kind, startsAt);

    return {
      cancelAtPeriodEnd: event.cancelAtPeriodEnd ?? false,
      kind,
      periodEndMs,
      stripeEventAt: eventAt,
      stripeStatus: status ?? current?.stripeStatus ?? "active",
      stripeSubscriptionId:
        event.subscriptionId ?? current?.stripeSubscriptionId ?? null,
    };
  }

  if (event.type === "invoice.paid") {
    if (named === null) {
      return null;
    }

    const startsAt = event.periodStartMs ?? nowMs;

    const periodEndMs = Math.max(
      event.periodEndMs ?? periodEndFor(named, startsAt),
      current?.periodEndMs ?? 0,
    );

    return {
      cancelAtPeriodEnd: current?.cancelAtPeriodEnd ?? false,
      kind: named,
      periodEndMs,
      stripeEventAt: eventAt,
      stripeStatus: "active",
      stripeSubscriptionId:
        event.subscriptionId ?? current?.stripeSubscriptionId ?? null,
    };
  }

  return null;
}

/**
 * Whether a stored paid plan has run out.
 * @param state The stored plan.
 * @param nowMs The current instant.
 * @returns True when a Stripe plan's paid period ended.
 */
export function planExpired(state: PlanState, nowMs: number): boolean {
  return (
    state.assignedBy === "stripe" &&
    state.periodEndMs !== null &&
    state.periodEndMs <= nowMs
  );
}
