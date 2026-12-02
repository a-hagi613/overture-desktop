/**
 * Invite-only admission (`docs/SPEC.md` §11.1, §11.4).
 *
 * A Google account is admitted only when the owner invited that address. The first sign-in consumes the
 * invitation, creates the account on the trial plan and nothing else; everybody else gets the waitlist page.
 * A revoked account is refused until the owner invites it again.
 */

import { and, eq, isNull } from "drizzle-orm";

import { invites, plans, users } from "@overture/shared/db/server-schema";
import { parsePlanKind } from "@overture/shared/plans";

import { randomToken } from "../crypto.ts";
import type { ServerDb } from "../db.ts";
import { planExpired } from "../billing/plans.ts";
import type { PlanChange, PlanState } from "../billing/plans.ts";

export type Admission =
  | { kind: "existing"; userId: string }
  | { kind: "invited" }
  | { kind: "waitlist" }
  | { kind: "revoked" };

/**
 * The one normal form an email address is stored in.
 * @param email The address Google returned.
 * @returns The trimmed, lowercased address.
 */
export function normaliseEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Decides whether this Google address may sign in.
 * @param db The database.
 * @param email The verified Google address.
 * @returns What the callback should do next.
 */
export function admissionFor(db: ServerDb, email: string): Admission {
  const address = normaliseEmail(email);

  const user = db
    .select({ id: users.id, revokedAt: users.revokedAt })
    .from(users)
    .where(eq(users.email, address))
    .get();

  if (user !== undefined) {
    return user.revokedAt === null
      ? { kind: "existing", userId: user.id }
      : { kind: "revoked" };
  }

  const invite = db
    .select({ email: invites.email })
    .from(invites)
    .where(and(eq(invites.email, address), isNull(invites.consumedAt)))
    .get();

  return invite === undefined ? { kind: "waitlist" } : { kind: "invited" };
}

/**
 * Creates the account for an invited address and consumes the invitation, on the trial plan, in one transaction.
 * @param db The database.
 * @param input The verified display name and the current instant.
 * @returns The new account id.
 */
export function admitInvitedUser(
  db: ServerDb,
  input: { email: string; name: string | null; nowMs: number },
): string {
  const address = normaliseEmail(input.email);
  const at = new Date(input.nowMs).toISOString();
  const userId = `usr_${randomToken(12)}`;

  return db.transaction((tx) => {
    tx.insert(users)
      .values({
        id: userId,
        email: address,
        name: input.name,
        createdAt: at,
        lastSeenAt: at,
        revokedAt: null,
      })
      .run();

    tx.insert(plans)
      .values({
        userId,
        kind: "trial",
        assignedAt: at,
        assignedBy: "invite",
      })
      .run();

    tx.update(invites)
      .set({ consumedAt: at })
      .where(and(eq(invites.email, address), isNull(invites.consumedAt)))
      .run();

    return userId;
  });
}

/** The subset of the database a plan writer needs; a transaction handle satisfies it too. */
export type PlanWriter = Pick<ServerDb, "insert" | "select" | "update">;

/** The stored plan row billing reads, including the Stripe fields. */
export interface StoredPlan extends PlanState {
  userId: string;
  assignedAt: string;
}

function planStateOf(row: {
  cancelAtPeriodEnd: boolean;
  kind: string;
  periodEndAt: string | null;
  assignedBy: string;
  stripeCustomerId: string | null;
  stripeEventAt: number | null;
  stripeStatus: string | null;
  stripeSubscriptionId: string | null;
}): StoredPlan | null {
  const kind = parsePlanKind(row.kind);

  if (kind === null) {
    return null;
  }

  return {
    assignedAt: "",
    assignedBy: row.assignedBy,
    cancelAtPeriodEnd: row.cancelAtPeriodEnd,
    kind,
    periodEndMs: row.periodEndAt === null ? null : Date.parse(row.periodEndAt),
    stripeCustomerId: row.stripeCustomerId,
    stripeEventAt: row.stripeEventAt,
    stripeStatus: row.stripeStatus,
    stripeSubscriptionId: row.stripeSubscriptionId,
    userId: "",
  };
}

/**
 * Reads an account's full plan row, creating the trial plan when an older account has none.
 * @param db The database.
 * @param userId The account.
 * @param nowMs The current instant.
 * @returns The stored plan, or null when the stored kind is not one of the four.
 */
export function planRecordFor(
  db: PlanWriter,
  userId: string,
  nowMs: number,
): StoredPlan | null {
  let row = db.select().from(plans).where(eq(plans.userId, userId)).get();

  if (row === undefined) {
    db.insert(plans)
      .values({
        assignedAt: new Date(nowMs).toISOString(),
        assignedBy: "default",
        kind: "trial",
        userId,
      })
      .run();

    row = db.select().from(plans).where(eq(plans.userId, userId)).get();
  }

  if (row === undefined) {
    return null;
  }

  const state = planStateOf(row);

  if (state === null) {
    return null;
  }

  const stored: StoredPlan = {
    ...state,
    assignedAt: row.assignedAt,
    userId: row.userId,
  };

  // A paid period that has run out returns the account to the trial, once, and says so in the row.
  if (planExpired(stored, nowMs)) {
    db.update(plans)
      .set({
        assignedAt: new Date(nowMs).toISOString(),
        assignedBy: "stripe_expired",
        cancelAtPeriodEnd: false,
        kind: "trial",
        periodEndAt: null,
        stripeEventAt: stored.stripeEventAt,
        stripeStatus: "canceled",
        stripeSubscriptionId: null,
      })
      .where(eq(plans.userId, userId))
      .run();

    return {
      ...stored,
      assignedAt: new Date(nowMs).toISOString(),
      assignedBy: "stripe_expired",
      cancelAtPeriodEnd: false,
      kind: "trial",
      periodEndMs: null,
      stripeStatus: "canceled",
      stripeSubscriptionId: null,
    };
  }

  return stored;
}

/**
 * Reads an account's plan, creating the trial plan row when an older account has none.
 * @param db The database.
 * @param userId The account.
 * @param nowMs The current instant.
 * @returns The stored plan name, or null when it is not a known plan.
 */
export function planRowFor(
  db: ServerDb,
  userId: string,
  nowMs: number,
): string | null {
  return planRecordFor(db, userId, nowMs)?.kind ?? null;
}

/**
 * Sets an account's plan (the `admin plan` command).
 *
 * An admin assignment is authoritative: it clears the paid period, so the Stripe expiry check and every later
 * webhook leave the account on the plan the owner chose (`§11.2`, §11.4).
 * @param db The database.
 * @param input The account, the plan and the current instant.
 * @returns False when no such account exists.
 */
export function setPlan(
  db: ServerDb,
  input: { userId: string; kind: string; nowMs: number; by: string },
): boolean {
  const exists = db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.id, input.userId))
    .get();

  if (exists === undefined) {
    return false;
  }

  db.insert(plans)
    .values({
      assignedAt: new Date(input.nowMs).toISOString(),
      assignedBy: input.by,
      kind: input.kind,
      userId: input.userId,
    })
    .onConflictDoUpdate({
      target: plans.userId,
      set: {
        assignedAt: new Date(input.nowMs).toISOString(),
        assignedBy: input.by,
        cancelAtPeriodEnd: false,
        kind: input.kind,
        periodEndAt: null,
      },
    })
    .run();

  return true;
}

/**
 * Links a Stripe customer id to one account. A customer already linked to another account is never stolen.
 * @param db The database.
 * @param input The account, the Stripe customer and the current instant.
 * @returns True when the link was stored.
 */
export function linkStripeCustomer(
  db: PlanWriter,
  input: { userId: string; stripeCustomerId: string; nowMs: number },
): boolean {
  const owner = db
    .select({ userId: plans.userId })
    .from(plans)
    .where(eq(plans.stripeCustomerId, input.stripeCustomerId))
    .get();

  if (owner !== undefined && owner.userId !== input.userId) {
    return false;
  }

  const row = db
    .select({ userId: plans.userId })
    .from(plans)
    .where(eq(plans.userId, input.userId))
    .get();

  if (row === undefined) {
    return false;
  }

  db.update(plans)
    .set({ stripeCustomerId: input.stripeCustomerId })
    .where(eq(plans.userId, input.userId))
    .run();

  return true;
}

/**
 * The account a Stripe customer belongs to.
 * @param db The database.
 * @param stripeCustomerId The Stripe customer id.
 * @returns The account id, or null.
 */
export function userIdForStripeCustomer(
  db: Pick<ServerDb, "select">,
  stripeCustomerId: string,
): string | null {
  return (
    db
      .select({ userId: plans.userId })
      .from(plans)
      .where(eq(plans.stripeCustomerId, stripeCustomerId))
      .get()?.userId ?? null
  );
}

/**
 * The account a Stripe subscription belongs to.
 * @param db The database.
 * @param stripeSubscriptionId The Stripe subscription id.
 * @returns The account id, or null.
 */
export function userIdForStripeSubscription(
  db: Pick<ServerDb, "select">,
  stripeSubscriptionId: string,
): string | null {
  return (
    db
      .select({ userId: plans.userId })
      .from(plans)
      .where(eq(plans.stripeSubscriptionId, stripeSubscriptionId))
      .get()?.userId ?? null
  );
}

/**
 * Writes the plan one verified Stripe event produced.
 * @param db The database.
 * @param userId The account.
 * @param change The plan change.
 * @param nowMs The current instant.
 */
export function applyPlanChange(
  db: Pick<ServerDb, "update">,
  userId: string,
  change: PlanChange,
  nowMs: number,
): void {
  db.update(plans)
    .set({
      assignedAt: new Date(nowMs).toISOString(),
      assignedBy: "stripe",
      cancelAtPeriodEnd: change.cancelAtPeriodEnd,
      kind: change.kind,
      periodEndAt:
        change.periodEndMs === null
          ? null
          : new Date(change.periodEndMs).toISOString(),
      stripeEventAt: change.stripeEventAt,
      stripeStatus: change.stripeStatus,
      stripeSubscriptionId: change.stripeSubscriptionId,
    })
    .where(eq(plans.userId, userId))
    .run();
}
