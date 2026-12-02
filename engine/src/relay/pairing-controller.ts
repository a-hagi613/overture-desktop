/**
 * The desktop's pairing, as the Settings screen drives it (`docs/SPEC.md` §13). Start makes the QR. Status asks the
 * server whether the phone has scanned and finished. When the phone has, the desktop shows a six-digit code, and the
 * pairing is kept only once the person types that code back: the code is what makes sure the two screens show the
 * same pairing. Forgetting clears the sealed record and the relay's copy. The server never sees the pairing secret.
 */

import { confirmationCodeOf } from "@overture/shared/pairing";

import type { RelayPairingStore } from "./pairing-store.ts";
import type {
  PairingFlowDependencies,
  PendingPairing,
} from "./pairing-flow.ts";
import { beginPairing, completePairing } from "./pairing-flow.ts";
import type { RelayPairing } from "./relay-client.ts";
import type { PairingHolder } from "./relay-wiring.ts";
import { persistRelayPairing } from "./relay-wiring.ts";

/** Where the pairing stands, as the Settings screen shows it. */
export type PairingStatus =
  | { state: "none"; paired: boolean }
  | { state: "waiting" }
  | { state: "confirm"; code: string }
  | { state: "expired" };

/** What the pairing controller offers the engine's routes. */
export interface PairingController {
  start: () => Promise<{ qr: string }>;
  status: () => Promise<PairingStatus>;
  confirm: (code: string) => Promise<boolean>;
  forget: () => void;
}

/** What the controller needs from the engine. */
export interface PairingControllerDependencies extends PairingFlowDependencies {
  store: RelayPairingStore;
  holder: PairingHolder;
}

/**
 * Makes the pairing controller.
 * @param deps The origin, token source, HTTP call, sealed store and the relay's holder.
 * @returns The controller the engine routes call.
 */
export function createPairingController(
  deps: PairingControllerDependencies,
): PairingController {
  let pending: PendingPairing | null = null;
  let awaiting: { pairing: RelayPairing; code: string } | null = null;

  return {
    start: async () => {
      awaiting = null;

      const started = await beginPairing(deps);

      pending = started;

      return { qr: started.qr };
    },
    status: async () => {
      if (awaiting !== null) {
        return { state: "confirm", code: awaiting.code };
      }

      if (pending === null) {
        return { state: "none", paired: deps.holder.current() !== null };
      }

      const outcome = await completePairing(pending, deps);

      if (outcome.kind === "expired") {
        pending = null;

        return { state: "expired" };
      }

      if (outcome.kind !== "paired") {
        return { state: "waiting" };
      }

      const code = await confirmationCodeOf(
        pending.desktopPublicKey,
        outcome.phonePublicKey,
      );

      awaiting = { pairing: outcome.pairing, code };
      pending = null;

      return { state: "confirm", code };
    },
    confirm: async (code: string) => {
      if (awaiting === null || awaiting.code !== code) {
        return false;
      }

      await persistRelayPairing(deps.store, deps.holder, awaiting.pairing);
      awaiting = null;

      return true;
    },
    forget: () => {
      pending = null;
      awaiting = null;
      deps.store.clear();
      deps.holder.set(null);
    },
  };
}
