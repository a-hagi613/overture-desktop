/**
 * Sessions and device tokens (`docs/SPEC.md` §11.1, §14.2).
 *
 * The database stores only a SHA-256 hash of every token, namespaced by what the token is for, so a database
 * read never yields a usable credential. Device tokens roll forward for 90 days on use and are revoked with the
 * account; a lost token means signing in again, never a lost database.
 */

import { and, eq, isNull, lt } from "drizzle-orm";

import { sessions, users } from "@overture/shared/db/server-schema";

import { randomToken, sha256Hex } from "../crypto.ts";
import type { ServerDb } from "../db.ts";

/** What a stored token hash belongs to. Namespacing stops a code being used as a session token. */
export type TokenKind = "session" | "desktop-code";

export interface SessionUser {
  sessionId: string;
  expiresAt: string;
  user: {
    id: string;
    email: string;
    name: string | null;
    revokedAt: string | null;
  };
}

/**
 * The stored hash of one token.
 * @param kind What the token is for.
 * @param token The raw token.
 * @returns The lowercase hex hash.
 */
export async function tokenHash(
  kind: TokenKind,
  token: string,
): Promise<string> {
  return await sha256Hex(`${kind}\u0000${token}`);
}

/**
 * Creates a fresh opaque token.
 * @returns A 256-bit base64url token.
 */
export function newToken(): string {
  return randomToken(32);
}

/**
 * Creates a fresh opaque session id.
 * @returns A prefixed id, inside the shared `IdSchema` bound.
 */
export function newSessionId(): string {
  return `ses_${randomToken(12)}`;
}

/**
 * Stores one token hash with its expiry.
 * @param db The database.
 * @param input The owner, token, expiry and kind.
 * @returns The session row id.
 */
export async function insertSession(
  db: ServerDb,
  input: {
    userId: string;
    kind: TokenKind;
    token: string;
    nowMs: number;
    expiresAtMs: number;
    id?: string | undefined;
  },
): Promise<string> {
  const id = input.id ?? newSessionId();

  db.insert(sessions)
    .values({
      id,
      userId: input.userId,
      tokenHash: await tokenHash(input.kind, input.token),
      createdAt: new Date(input.nowMs).toISOString(),
      expiresAt: new Date(input.expiresAtMs).toISOString(),
      revokedAt: null,
    })
    .run();

  return id;
}

/**
 * Finds the user behind a raw token, refusing an expired, revoked or deleted session.
 * @param db The database.
 * @param token The raw bearer token or cookie value.
 * @param nowMs The current instant.
 * @param kind What the token is for.
 * @returns The session and user, or null.
 */
export async function resolveToken(
  db: ServerDb,
  token: string,
  nowMs: number,
  kind: TokenKind = "session",
): Promise<SessionUser | null> {
  const hash = await tokenHash(kind, token);

  const row = db
    .select({
      sessionId: sessions.id,
      tokenHash: sessions.tokenHash,
      expiresAt: sessions.expiresAt,
      revokedAt: sessions.revokedAt,
      userId: users.id,
      email: users.email,
      name: users.name,
      userRevokedAt: users.revokedAt,
    })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(and(eq(sessions.tokenHash, hash), isNull(sessions.revokedAt)))
    .get();

  if (row === undefined) {
    return null;
  }

  if (Date.parse(row.expiresAt) <= nowMs) {
    return null;
  }

  if (row.userRevokedAt !== null) {
    return null;
  }

  return {
    sessionId: row.sessionId,
    expiresAt: row.expiresAt,
    user: {
      id: row.userId,
      email: row.email,
      name: row.name,
      revokedAt: row.userRevokedAt,
    },
  };
}

/**
 * Rolls a session's expiry forward, at most once an hour, and notes the user was seen.
 * @param db The database.
 * @param session The session just resolved.
 * @param nowMs The current instant.
 * @param ttlMs How far the expiry may roll.
 */
export function touchSession(
  db: ServerDb,
  session: SessionUser,
  nowMs: number,
  ttlMs: number,
): void {
  const current = Date.parse(session.expiresAt);

  if (current < nowMs + ttlMs - 60 * 60 * 1000) {
    db.update(sessions)
      .set({ expiresAt: new Date(nowMs + ttlMs).toISOString() })
      .where(eq(sessions.id, session.sessionId))
      .run();
  }

  db.update(users)
    .set({ lastSeenAt: new Date(nowMs).toISOString() })
    .where(eq(users.id, session.user.id))
    .run();
}

/**
 * Revokes one session.
 * @param db The database.
 * @param sessionId The session to revoke.
 * @param nowMs The current instant.
 */
export function revokeSession(
  db: ServerDb,
  sessionId: string,
  nowMs: number,
): void {
  db.update(sessions)
    .set({ revokedAt: new Date(nowMs).toISOString() })
    .where(and(eq(sessions.id, sessionId), isNull(sessions.revokedAt)))
    .run();
}

/**
 * Rotates a one-time desktop code row into the rolling device token row.
 * @param db The database.
 * @param sessionId The row created for the code.
 * @param token The new raw device token.
 * @param nowMs The current instant.
 * @param ttlMs The device token lifetime.
 * @returns The new expiry as an ISO instant.
 */
export async function rotateToSessionToken(
  db: ServerDb,
  sessionId: string,
  token: string,
  nowMs: number,
  ttlMs: number,
): Promise<string> {
  const expiresAt = new Date(nowMs + ttlMs).toISOString();

  db.update(sessions)
    .set({
      tokenHash: await tokenHash("session", token),
      expiresAt,
    })
    .where(eq(sessions.id, sessionId))
    .run();

  return expiresAt;
}

/**
 * Deletes rows whose expiry has passed, so one-time codes and retired device tokens do not accumulate.
 * @param db The database.
 * @param nowMs The current instant.
 */
export function pruneExpiredSessions(db: ServerDb, nowMs: number): void {
  db.delete(sessions)
    .where(lt(sessions.expiresAt, new Date(nowMs).toISOString()))
    .run();
}

/**
 * Revokes every live session for one account.
 * @param db The database.
 * @param userId The account.
 * @param nowMs The current instant.
 */
export function revokeUserSessions(
  db: ServerDb,
  userId: string,
  nowMs: number,
): void {
  db.update(sessions)
    .set({ revokedAt: new Date(nowMs).toISOString() })
    .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)))
    .run();
}
