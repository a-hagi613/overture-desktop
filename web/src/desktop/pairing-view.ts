import type { z } from "zod";

import type { PairingStatusResponseSchema } from "@overture/shared";

/** Where the engine says the phone pairing stands (`docs/SPEC.md` §13). */
export type PairingStatus = z.output<typeof PairingStatusResponseSchema>;

/** Which parts of the pairing card the current answer draws. */
export interface PairingView {
  readonly showCancel: boolean;
  readonly showConfirm: boolean;
  readonly showExpired: boolean;
  readonly showPaired: boolean;
  readonly showQr: boolean;
  readonly showStart: boolean;
  readonly showUnavailable: boolean;
  readonly showUnpair: boolean;
  readonly showWaiting: boolean;
}

/**
 * Decides what the pairing card shows. It mirrors the old Settings card: a fresh or expired pairing offers the
 * start button, a waiting pairing shows the QR only while this window still holds it, and the six-digit check
 * replaces it once the phone has finished.
 * @param status The engine's answer, or undefined before the first one arrives.
 * @param hasQr Whether this window still holds the QR text the engine returned.
 * @param unavailable Whether asking the engine failed.
 * @returns The parts to draw.
 */
export function pairingView(
  status: PairingStatus | undefined,
  hasQr: boolean,
  unavailable: boolean,
): PairingView {
  const state = status?.state;
  const paired = status?.state === "none" && status.paired;

  return {
    showCancel: state === "waiting" || state === "confirm",
    showConfirm: state === "confirm",
    showExpired: state === "expired",
    showPaired: paired,
    showQr: state === "waiting" && hasQr,
    showStart: status === undefined || state === "none" || state === "expired",
    showUnavailable: unavailable,
    showUnpair: paired,
    showWaiting: state === "waiting",
  };
}
