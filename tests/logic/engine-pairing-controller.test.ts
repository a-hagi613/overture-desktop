import { describe, expect, test } from "bun:test";

import { createPairingController } from "@overture/engine/relay/pairing-controller";
import type {
  RelayPairingStore,
  StoredRelayPairing,
} from "@overture/engine/relay/pairing-store";
import { pairingHolder } from "@overture/engine/relay/relay-wiring";
import { parsePairingQr, confirmationCodeOf } from "@overture/shared/pairing";
import { generatePhoneKeyPair } from "@overture/shared/phone-crypto";

const SERVER = "https://overture-next.example.test";
const TOKEN = "device_token_controller_test";

/**
 * A store kept in memory, behind the same interface the sealed store uses.
 * @returns The store and a reader for what it holds.
 */
function memoryStore(): RelayPairingStore & {
  current: () => StoredRelayPairing | null;
} {
  let saved: StoredRelayPairing | null = null;

  return {
    current: () => saved,
    load: () => saved,
    save: (pairing: StoredRelayPairing) => {
      saved = pairing;
    },
    clear: () => {
      saved = null;
    },
  };
}

/**
 * Builds the fetch stand-in.
 * @param bodies The responses in order.
 * @returns The fetch function.
 */
function answering(bodies: unknown[]) {
  let next = 0;

  return async () => {
    const body = bodies[next] ?? {};
    next += 1;

    return new Promise<Response>((resolve) => {
      resolve(Response.json(body, { status: 200 }));
    });
  };
}

describe("§13 the desktop pairing controller", () => {
  test("start shows a QR; status reports waiting until the phone finishes", async () => {
    const controller = createPairingController({
      serverOrigin: SERVER,
      tokens: { get: () => TOKEN },
      fetchImpl: answering([
        { expiresAt: "2026-12-03T00:05:00.000Z" },
        { state: "waiting", phonePublicKey: null },
      ]),
      store: memoryStore(),
      holder: pairingHolder(),
    });

    const { qr } = await controller.start();

    expect(parsePairingQr(qr).ok).toBe(true);
    expect(await controller.status()).toEqual({ state: "waiting" });
  });

  test("a finished phone yields a six-digit code, and the pairing is kept only once it is typed back", async () => {
    const store = memoryStore();
    const holder = pairingHolder();
    const phone = await generatePhoneKeyPair();

    const started = {
      fetchImpl: answering([
        { expiresAt: "2026-12-03T00:05:00.000Z" },
        { state: "paired", phonePublicKey: phone.publicKey },
      ]),
    };

    const controller = createPairingController({
      serverOrigin: SERVER,
      tokens: { get: () => TOKEN },
      fetchImpl: started.fetchImpl,
      store,
      holder,
    });

    const { qr } = await controller.start();
    const parsed = parsePairingQr(qr);

    if (!parsed.ok) {
      throw new Error("the QR did not parse");
    }

    const code = await confirmationCodeOf(
      parsed.payload.desktopPublicKey,
      phone.publicKey,
    );

    const status = await controller.status();

    expect(status).toEqual({ state: "confirm", code });
    expect(code).toMatch(/^\d{6}$/u);
    expect(store.current()).toBeNull();
    expect(holder.current()).toBeNull();

    expect(await controller.confirm("000000")).toBe(code === "000000");
    expect(await controller.confirm(code)).toBe(true);
    expect(store.current()?.relayId).toBe(parsed.payload.relayId);
    expect(holder.current()?.relayId).toBe(parsed.payload.relayId);
  });

  test("forget clears the sealed record and the relay's copy", async () => {
    const store = memoryStore();
    const holder = pairingHolder();

    const key = await crypto.subtle.generateKey(
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"],
    );

    store.save({ relayId: "relay_forget", keyRaw: "AAAA" });
    holder.set({ relayId: "relay_forget", key });

    const controller = createPairingController({
      serverOrigin: SERVER,
      tokens: { get: () => TOKEN },
      fetchImpl: answering([]),
      store,
      holder,
    });

    controller.forget();

    expect(store.current()).toBeNull();
    expect(holder.current()).toBeNull();
    expect(await controller.status()).toEqual({ state: "none", paired: false });
  });
});
