import { describe, expect, test } from "bun:test";
import { z } from "zod";

import { answerFrame } from "@overture/engine/relay/relay-client";
import type { LocalAnswer } from "@overture/engine/relay/relay-client";
import {
  confirmPairing,
  pairFromQr,
  requestFromDesktop,
} from "@overture/web/phone/relay-client";
import type {
  PhonePairing,
  PhoneSocket,
  PhoneStore,
  PhoneTransport,
} from "@overture/web/phone/relay-client";
import {
  deriveRelayKey,
  generatePhoneKeyPair,
  sealRelayEnvelope,
} from "@overture/shared/phone-crypto";
import {
  encodePairingQr,
  generatePairingSecret,
} from "@overture/shared/pairing";

const RELAY_ID = "relay_phone_0001";

const PairBodySchema = z.object({ phonePublicKey: z.string() });

/**
 * A promise of a local answer, for handlers that answer without waiting.
 * @param value The answer.
 * @returns The answer as a promise.
 */
async function answered(value: LocalAnswer): Promise<LocalAnswer> {
  return new Promise<LocalAnswer>((resolve) => {
    resolve(value);
  });
}

/**
 * A promise of an HTTP response with the given status and body.
 * @param status The status code.
 * @param body The response body text.
 * @returns The response as a promise.
 */
async function responded(status: number, body: string): Promise<Response> {
  return new Promise<Response>((resolve) => {
    resolve(new Response(body, { status }));
  });
}

/**
 * An in-memory store standing in for the phone's IndexedDB.
 * @returns The store, plus a view of what it holds.
 */
function memoryStore(): PhoneStore & { held: () => PhonePairing | null } {
  let held: PhonePairing | null = null;
  let pending: PhonePairing | null = null;

  return {
    read: async () =>
      new Promise<PhonePairing | null>((resolve) => {
        resolve(held);
      }),
    write: async (next: PhonePairing) => {
      held = next;

      return new Promise<void>((resolve) => {
        resolve();
      });
    },
    readPending: async () =>
      new Promise<PhonePairing | null>((resolve) => {
        resolve(pending);
      }),
    writePending: async (next: PhonePairing) => {
      pending = next;

      return new Promise<void>((resolve) => {
        resolve();
      });
    },
    clearPending: async () => {
      pending = null;

      return new Promise<void>((resolve) => {
        resolve();
      });
    },
    held: () => held,
  };
}

/**
 * A desktop that pairs with a phone the way the engine does, and answers relay frames with the engine's own handler.
 * @param relayId The pairing's relay id.
 * @returns Its QR text, its secret, the key adoption step, and the answer step.
 */
async function desktopFor(relayId: string) {
  const desktop = await generatePhoneKeyPair();
  const secret = generatePairingSecret();

  const qr = encodePairingQr({
    relayId,
    desktopPublicKey: desktop.publicKey,
    pairingSecret: secret,
  });

  let desktopKey: CryptoKey | null = null;
  let desktopCounter = 1;
  let phoneCounterSeen = 0;

  /**
   * Derives the desktop's key once the phone's public key is known, as the server relays it.
   * @param phonePublicKey The phone's public key from the pairing request.
   */
  async function adopt(phonePublicKey: string): Promise<void> {
    desktopKey = await deriveRelayKey(
      desktop.privateKey,
      phonePublicKey,
      relayId,
      secret,
    );
  }

  /**
   * Answers one phone frame with the engine's handler, or returns null when there is nothing to send.
   * @param text The phone's frame text.
   * @returns The desktop's reply text, or null.
   */
  async function answer(text: string): Promise<string | null> {
    if (desktopKey === null) {
      return null;
    }

    const outcome = await answerFrame(text, {
      key: desktopKey,
      relayId,
      lastPhoneCounter: phoneCounterSeen,
      nextDesktopCounter: desktopCounter,
      answer: async (_method, path) =>
        answered({ status: 200, body: JSON.stringify({ path, ready: 3 }) }),
    });

    if (outcome.kind !== "reply") {
      return null;
    }

    phoneCounterSeen = outcome.phoneCounter;
    desktopCounter += 1;

    return outcome.text;
  }

  return { qr, secret, adopt, answer };
}

type Desktop = Awaited<ReturnType<typeof desktopFor>>;

/**
 * A transport whose socket hands each phone frame to the desktop and delivers the reply.
 * @param desktop The desktop side.
 * @returns The transport.
 */
function transportTo(desktop: Desktop): PhoneTransport {
  return {
    open: (): PhoneSocket => {
      let handler: ((text: string) => void) | null = null;

      /**
       * Hands a phone frame to the desktop and delivers its reply, if any.
       * @param text The phone's frame text.
       */
      async function respondTo(text: string): Promise<void> {
        const reply = await desktop.answer(text);

        if (reply !== null && handler !== null) {
          handler(reply);
        }
      }

      return {
        send: (text: string) => {
          void respondTo(text);
        },
        close: () => undefined,
        onMessage: (next: (text: string) => void) => {
          handler = next;
        },
      };
    },
  };
}

/**
 * Pairs a phone with a desktop, returning the store the phone now holds.
 * @param desktop The desktop side.
 * @returns The store, and the phone's public key as the server relayed it.
 */
async function pairPhone(desktop: Desktop) {
  const store = memoryStore();
  let phonePublic = "";

  const result = await pairFromQr(desktop.qr, store, async (_url, init) => {
    phonePublic = PairBodySchema.parse(JSON.parse(init.body)).phonePublicKey;

    return responded(200, JSON.stringify({ paired: true }));
  });

  await desktop.adopt(phonePublic);

  // The user compares the 6-digit match on both screens and confirms it; only then does the phone read.
  await confirmPairing(store);

  return { store, result };
}

describe("§13 phone pairs from the QR without sending the secret", () => {
  test("the phone derives the key and the secret never leaves the phone", async () => {
    const desktop = await desktopFor(RELAY_ID);
    const bodies: string[] = [];
    const store = memoryStore();

    const result = await pairFromQr(desktop.qr, store, async (_url, init) => {
      bodies.push(init.body);

      return responded(200, JSON.stringify({ paired: true }));
    });

    expect(result).toBe("paired");
    // The pairing waits for the match in its own slot; the working pairing is not written until it is confirmed.
    expect(store.held()).toBeNull();
    expect(await store.readPending()).toMatchObject({
      relayId: RELAY_ID,
      confirmed: false,
    });
    expect(bodies.join(" ")).not.toContain(desktop.secret);
  });

  test("a QR the server refuses leaves nothing stored", async () => {
    const desktop = await desktopFor(RELAY_ID);
    const store = memoryStore();

    const result = await pairFromQr(desktop.qr, store, async () =>
      responded(404, "{}"),
    );

    expect(result).toBe("refused");
    expect(store.held()).toBeNull();
  });
});

describe("§13 phone reads an allowed route through the relay", () => {
  test("the desktop's answer to a phone request comes back opened and verified", async () => {
    const desktop = await desktopFor(RELAY_ID);
    const { store } = await pairPhone(desktop);

    const result = await requestFromDesktop("/api/v1/today", {
      store,
      transport: transportTo(desktop),
      timeoutMs: 2000,
    });

    expect(result).toEqual({
      kind: "answer",
      status: 200,
      body: JSON.stringify({ path: "/api/v1/today", ready: 3 }),
    });
  });

  test("with no desktop answer the phone reports offline rather than an empty success", async () => {
    const desktop = await desktopFor(RELAY_ID);
    const { store } = await pairPhone(desktop);

    const silent: PhoneTransport = {
      open: () => ({
        send: () => undefined,
        close: () => undefined,
        onMessage: () => undefined,
      }),
    };

    const result = await requestFromDesktop("/api/v1/today", {
      store,
      transport: silent,
      timeoutMs: 50,
    });

    expect(result).toEqual({ kind: "offline" });
  });

  test("a desktop answer that does not verify is refused and the phone reports offline", async () => {
    const desktop = await desktopFor(RELAY_ID);
    const { store } = await pairPhone(desktop);

    const wrongKey = await deriveRelayKey(
      (await generatePhoneKeyPair()).privateKey,
      (await generatePhoneKeyPair()).publicKey,
      RELAY_ID,
      desktop.secret,
    );

    const forgedEnvelope = await sealRelayEnvelope(
      wrongKey,
      {
        sender: "desktop",
        relayId: RELAY_ID,
        id: "forged",
        kind: "response",
        counter: 1,
      },
      { status: 200, body: "{}" },
    );

    const forged: PhoneTransport = {
      open: () => ({
        send: () => undefined,
        close: () => undefined,
        onMessage: (handler: (text: string) => void) => {
          handler(JSON.stringify(forgedEnvelope));
        },
      }),
    };

    const result = await requestFromDesktop("/api/v1/today", {
      store,
      transport: forged,
      timeoutMs: 50,
    });

    expect(result).toEqual({ kind: "offline" });
  });

  test("a phone with no pairing reads as unpaired and sends nothing", async () => {
    const store = memoryStore();
    let opened = 0;

    const transport: PhoneTransport = {
      open: () => {
        opened += 1;

        return {
          send: () => undefined,
          close: () => undefined,
          onMessage: () => undefined,
        };
      },
    };

    const result = await requestFromDesktop("/api/v1/today", {
      store,
      transport,
      timeoutMs: 50,
    });

    expect(result).toEqual({ kind: "unpaired" });
    expect(opened).toBe(0);
  });
});

describe("§13 phone counters move forward under overlapping reads", () => {
  test("two reads at once both get answers and the stored phone counter never moves back", async () => {
    const desktop = await desktopFor(RELAY_ID);
    const { store } = await pairPhone(desktop);
    const transport = transportTo(desktop);

    const [first, second] = await Promise.all([
      requestFromDesktop("/api/v1/today", {
        store,
        transport,
        timeoutMs: 2000,
      }),
      requestFromDesktop("/api/v1/today", {
        store,
        transport,
        timeoutMs: 2000,
      }),
    ]);

    expect(first.kind).toBe("answer");
    expect(second.kind).toBe("answer");
    expect(store.held()?.phoneCounter).toBe(2);
  });
});
