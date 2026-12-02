/**
 * The decisions behind the phone relay socket (`docs/SPEC.md` §13).
 *
 * The Worker admits a socket only after the AccountDO has checked the pairing; the RelayDO then routes frames by
 * these rules. The server reads no plaintext: it checks who may connect, which frame kinds each side may send,
 * and the size bound. Everything inside the envelope stays opaque.
 */

import { isForwardableRelayFrame } from "@overture/shared/relay";
import type { RelayEnvelope } from "@overture/shared/relay";

/** Which side of a pairing a socket belongs to. */
export type RelayRole = "desktop" | "phone";

/** The pairing fields admission reads. */
export interface RelayPairingFacts {
  userId: string;
  consumedAt: string | null;
  revokedAt: string | null;
}

/** A refusal the Worker turns into a status code and a generic body. */
export interface RelayAdmissionRefusal {
  status: 403 | 404 | 409;
  error: "pairing_not_found" | "pairing_revoked" | "pairing_not_finished";
}

/** Frame kinds each side may send. A side never sends the other side's kinds. */
const SENDABLE_KINDS: Record<RelayRole, readonly RelayEnvelope["kind"][]> = {
  phone: ["request", "ping"],
  desktop: ["response", "pong"],
};

/**
 * Decides whether a socket may join the relay for a pairing.
 * A missing pairing and another account's pairing look the same. A phone waits until its pairing finished.
 * @param pairing The stored pairing for the relay id, or null.
 * @param input The signed-in account and the role it connects as.
 * @returns The refusal, or null when the socket may join.
 */
export function admitRelay(
  pairing: RelayPairingFacts | null,
  input: { userId: string; role: RelayRole },
): RelayAdmissionRefusal | null {
  if (pairing === null || pairing.userId !== input.userId) {
    return { status: 404, error: "pairing_not_found" };
  }

  if (pairing.revokedAt !== null) {
    return { status: 403, error: "pairing_revoked" };
  }

  if (input.role === "phone" && pairing.consumedAt === null) {
    return { status: 409, error: "pairing_not_finished" };
  }

  return null;
}

/**
 * Decides where a frame goes. The frame must be small enough, and of a kind its sender may send.
 * @param from The side that sent the frame.
 * @param envelope The envelope as received, already parsed.
 * @returns The receiving side, or a refusal reason.
 */
export function routeFrame(
  from: RelayRole,
  envelope: RelayEnvelope,
): { ok: true; to: RelayRole } | { ok: false; reason: "kind" | "size" } {
  if (!SENDABLE_KINDS[from].includes(envelope.kind)) {
    return { ok: false, reason: "kind" };
  }

  if (!isForwardableRelayFrame(envelope)) {
    return { ok: false, reason: "size" };
  }

  return { ok: true, to: from === "phone" ? "desktop" : "phone" };
}

/**
 * The role a request's credential may connect as. A device token is the desktop engine's; a browser session is the
 * phone's. The role in the request is checked against this, so a phone session can never take the desktop's place.
 * @param credential What the request authenticated with.
 * @returns The one role that credential may connect as.
 */
export function credentialRole(credential: {
  hasDeviceToken: boolean;
}): RelayRole {
  return credential.hasDeviceToken ? "desktop" : "phone";
}

/** How many frames one socket may send in one window. A paired phone must not be able to flood the desktop. */
export const RELAY_FRAME_BUDGET = { maxFrames: 60, windowMs: 10_000 } as const;

/**
 * One socket's frame budget as stored: the window it opened at and how many frames it has taken in that window.
 * It is plain JSON, kept with the socket, so a hibernated socket that wakes keeps its count.
 */
export interface BudgetState {
  windowStart: number | null;
  taken: number;
}

/** The budget of a socket that has not sent a frame yet. */
export const FRESH_BUDGET: BudgetState = { windowStart: null, taken: 0 };

/** The frames a socket may send in one window, and the window's length in milliseconds. */
export interface FrameLimits {
  maxFrames: number;
  windowMs: number;
}

/** The outcome of one frame against the budget: whether it passes, and the state to store afterwards. */
export interface BudgetStep {
  allowed: boolean;
  next: BudgetState;
}

/**
 * Decides whether one more frame may pass, and returns the budget to store afterwards.
 * @param state The stored budget.
 * @param nowMs The instant the frame arrived.
 * @param limits The frames allowed per window and the window length in milliseconds.
 * @returns Whether the frame is allowed, and the state to store.
 */
export function takeFrame(
  state: BudgetState,
  nowMs: number,
  limits: FrameLimits,
): BudgetStep {
  const windowOpen =
    state.windowStart !== null && nowMs - state.windowStart < limits.windowMs;

  const current: BudgetState = windowOpen
    ? state
    : { windowStart: nowMs, taken: 0 };

  if (current.taken >= limits.maxFrames) {
    return { allowed: false, next: current };
  }

  return {
    allowed: true,
    next: { windowStart: current.windowStart, taken: current.taken + 1 },
  };
}
