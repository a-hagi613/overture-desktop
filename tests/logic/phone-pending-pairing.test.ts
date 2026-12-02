import { describe, expect, test } from "bun:test";

import {
  encodePairingQr,
  generatePairingSecret,
} from "@overture/shared/pairing";
import {
  deriveRelayKey,
  generatePhoneKeyPair,
} from "@overture/shared/phone-crypto";

import {
  cancelPendingPairing,
  confirmPairing,
  pairFromQrWithCode,
  requestFromDesktop,
} from "@overture/web/phone/relay-client";
import type {
  PhonePairing,
  PhoneStore,
  PhoneTransport,
} from "@overture/web/phone/relay-client";

/**
 * A promise of a value, for fakes that answer asynchronously.
 * @param value The value to answer with.
 * @returns A promise that resolves to it.
 */
async function settled<T>(value: T): Promise<T> {
  return new Promise<T>((resolve) => {
    resolve(value);
  });
}

/**
 * A store with two slots, as the phone keeps them: the working pairing, and a pending one awaiting the match.
 * @returns The store, and a view of both slots.
 */
function twoSlotStore(): PhoneStore & {
  working: () => PhonePairing | null;
  pending: () => PhonePairing | null;
} {
  let working: PhonePairing | null = null;
  let pending: PhonePairing | null = null;

  return {
    read: async () => settled(working),
    write: async (next) => {
      working = next;

      return settled(undefined);
    },
    readPending: async () => settled(pending),
    writePending: async (next) => {
      pending = next;

      return settled(undefined);
    },
    clearPending: async () => {
      pending = null;

      return settled(undefined);
    },
    working: () => working,
    pending: () => pending,
  };
}

/**
 * A confirmed pairing with a relay id, standing in for a desktop the phone already uses.
 * @param relayId The relay id of the working pairing.
 * @returns The pairing.
 */
async function workingPairing(relayId: string): Promise<PhonePairing> {
  const desktop = await generatePhoneKeyPair();
  const phone = await generatePhoneKeyPair();

  const key = await deriveRelayKey(
    phone.privateKey,
    desktop.publicKey,
    relayId,
    generatePairingSecret(),
  );

  return { relayId, key, phoneCounter: 4, desktopCounter: 4, confirmed: true };
}

/**
 * A server that accepts the pairing finish.
 * @returns The accepting response.
 */
async function serverAccepts(): Promise<Response> {
  return settled(Response.json({ paired: true }));
}

/**
 * A desktop's QR text for a new pairing, and a server that accepts the finish.
 * @param relayId The new pairing's relay id.
 * @returns The QR text and the fetch to pair with.
 */
async function newPairingQr(relayId: string) {
  const desktop = await generatePhoneKeyPair();

  const qr = encodePairingQr({
    relayId,
    desktopPublicKey: desktop.publicKey,
    pairingSecret: generatePairingSecret(),
  });

  return { qr, fetchImpl: serverAccepts };
}

describe("§13 a new pairing never touches the working pairing until the match is confirmed", () => {
  test("starting a new pairing leaves the working pairing exactly as it was", async () => {
    const store = twoSlotStore();
    const before = await workingPairing("relay_old");

    await store.write(before);

    const { qr, fetchImpl } = await newPairingQr("relay_new");

    await pairFromQrWithCode(qr, store, fetchImpl);

    expect(store.working()).toEqual(before);
    expect(store.pending()?.relayId).toBe("relay_new");
    expect(store.pending()?.confirmed).toBe(false);
  });

  test("cancel restores the previous state: the working pairing stays and the pending one is gone", async () => {
    const store = twoSlotStore();
    const before = await workingPairing("relay_old");

    await store.write(before);

    const { qr, fetchImpl } = await newPairingQr("relay_new");

    await pairFromQrWithCode(qr, store, fetchImpl);
    await cancelPendingPairing(store);

    expect(store.working()).toEqual(before);
    expect(store.pending()).toBeNull();
  });

  test("confirming the match promotes the new pairing and clears the pending slot", async () => {
    const store = twoSlotStore();

    await store.write(await workingPairing("relay_old"));

    const { qr, fetchImpl } = await newPairingQr("relay_new");

    await pairFromQrWithCode(qr, store, fetchImpl);

    expect(await confirmPairing(store)).toBe(true);
    expect(store.working()?.relayId).toBe("relay_new");
    expect(store.working()?.confirmed).toBe(true);
    expect(store.pending()).toBeNull();
  });

  test("with nothing pending, confirming does nothing and says so", async () => {
    const store = twoSlotStore();

    await store.write(await workingPairing("relay_old"));

    expect(await confirmPairing(store)).toBe(false);
    expect(store.working()?.relayId).toBe("relay_old");
  });

  test("reads while the new pairing awaits its match still go to the working desktop", async () => {
    const store = twoSlotStore();

    await store.write(await workingPairing("relay_old"));

    const { qr, fetchImpl } = await newPairingQr("relay_new");

    await pairFromQrWithCode(qr, store, fetchImpl);

    const opened: string[] = [];

    const transport: PhoneTransport = {
      open: (relayId) => {
        opened.push(relayId);

        return {
          send: () => undefined,
          close: () => undefined,
          onMessage: () => undefined,
        };
      },
    };

    await requestFromDesktop("/api/v1/today", {
      store,
      transport,
      timeoutMs: 20,
    });

    expect(opened).toEqual(["relay_old"]);
  });
});
