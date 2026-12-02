/**
 * Invite-only admission (`docs/SPEC.md` §11.1, §11.4).
 *
 * A Google account is admitted only when the owner invited that address. The first sign-in consumes the
 * invitation, creates the account on the trial plan and nothing else; everybody else gets the waitlist page.
 * A revoked account is refused until the owner invites it again.
 */

import { and, eq, isNull } from "drizzle-orm";

import { invites, plans, users } from "@overture/shared/db/server-schema";

import { randomToken } from "../crypto.ts";
import type { ServerDb } from "../db.ts";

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
  const row = db
    .select({ kind: plans.kind })
    .from(plans)
    .where(eq(plans.userId, userId))
    .get();

  if (row !== undefined) {
    return row.kind;
  }

  db.insert(plans)
    .values({
      userId,
      kind: "trial",
      assignedAt: new Date(nowMs).toISOString(),
      assignedBy: "default",
    })
    .run();

  return "trial";
}

/**
 * Sets an account's plan (the `admin plan` command).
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
      userId: input.userId,
      kind: input.kind,
      assignedAt: new Date(input.nowMs).toISOString(),
      assignedBy: input.by,
    })
    .onConflictDoUpdate({
      target: plans.userId,
      set: {
        kind: input.kind,
        assignedAt: new Date(input.nowMs).toISOString(),
        assignedBy: input.by,
      },
    })
    .run();

  return true;
}
