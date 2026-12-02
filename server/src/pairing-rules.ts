/**
 * The decisions behind `POST /v1/pair/start`, `POST /v1/pair/finish` and `GET /v1/pair/status` (`docs/SPEC.md` §13).
 *
 * Kept pure so the rules are tested without a database: a pairing is single-use, expires after
 * `PAIRING_TTL_MS`, belongs to one account, and a wrong auth key and an unknown pairing look the same to the caller.
 */

/** How long a QR code stays good after the desktop shows it: five minutes. */
export const PAIRING_TTL_MS = 5 * 60 * 1000;

/** The pairing fields the decisions read. */
export interface PairingFacts {
  userId: string;
  expiresAt: string;
  consumedAt: string | null;
}

/** A refusal the route turns into a status code and a generic body. */
export interface PairingRefusal {
  status: 404 | 409 | 410;
  error: "pairing_not_found" | "pairing_consumed" | "pairing_expired";
}

/**
 * The instant a new pairing expires.
 * @param nowMs The current time in milliseconds.
 * @returns The expiry as an ISO string.
 */
export function pairingExpiry(nowMs: number): string {
  return new Date(nowMs + PAIRING_TTL_MS).toISOString();
}

/**
 * Whether a pairing has passed its expiry.
 * @param expiresAt The stored expiry.
 * @param nowMs The current time in milliseconds.
 * @returns True once the expiry has passed.
 */
export function isExpired(expiresAt: string, nowMs: number): boolean {
  return Date.parse(expiresAt) <= nowMs;
}

/**
 * Decides whether a phone may finish a pairing. The auth-key check is done by the caller, because it is asynchronous.
 * A missing pairing, another account's pairing and a wrong auth key all return `pairing_not_found`, so the response
 * never tells a caller which relay ids exist.
 * @param pairing The stored pairing, or null when none has this relay id.
 * @param input The caller's account, the clock, and whether the auth key matched the verifier.
 * @returns The refusal, or null when the pairing may be finished.
 */
export function finishRefusal(
  pairing: PairingFacts | null,
  input: { userId: string; nowMs: number; authKeyMatches: boolean },
): PairingRefusal | null {
  if (
    pairing === null ||
    pairing.userId !== input.userId ||
    !input.authKeyMatches
  ) {
    return { status: 404, error: "pairing_not_found" };
  }

  if (pairing.consumedAt !== null) {
    return { status: 409, error: "pairing_consumed" };
  }

  if (isExpired(pairing.expiresAt, input.nowMs)) {
    return { status: 410, error: "pairing_expired" };
  }

  return null;
}

/**
 * The state the desktop polls: waiting until the phone finishes, paired after, expired when the window closes unused.
 * @param pairing The stored pairing.
 * @param nowMs The current time in milliseconds.
 * @returns `paired` once consumed, else `expired` or `waiting`.
 */
export function pairingState(
  pairing: PairingFacts,
  nowMs: number,
): "waiting" | "paired" | "expired" {
  if (pairing.consumedAt !== null) {
    return "paired";
  }

  return isExpired(pairing.expiresAt, nowMs) ? "expired" : "waiting";
}
