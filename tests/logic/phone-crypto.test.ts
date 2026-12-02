import { describe, expect, test } from "bun:test";

import { generatePairingSecret } from "@overture/shared/pairing";
import {
  exportRelayKey,
  importRelayKey,
  generatePhoneKeyPair,
  deriveRelayKey,
  openRelayEnvelope,
  pairingCode,
  parseRelayEnvelope,
  sealRelayEnvelope,
} from "@overture/shared/phone-crypto";
import {
  RELAY_PROTOCOL_VERSION,
  RelayEnvelopeSchema,
} from "@overture/shared/relay";

const RELAY_ID = "relay_test_0001";

/**
 * Builds a desktop and phone key pair and the shared relay key both sides derive from them.
 * @returns Both keys and the public halves each side sends.
 */
async function pairedKeys() {
  const desktop = await generatePhoneKeyPair();
  const phone = await generatePhoneKeyPair();
  const secret = generatePairingSecret();

  const desktopKey = await deriveRelayKey(
    desktop.privateKey,
    phone.publicKey,
    RELAY_ID,
    secret,
  );

  const phoneKey = await deriveRelayKey(
    phone.privateKey,
    desktop.publicKey,
    RELAY_ID,
    secret,
  );

  return { desktop, phone, desktopKey, phoneKey };
}

describe("phone relay crypto (§13)", () => {
  test("both sides derive the same AES-GCM key from ECDH + HKDF", async () => {
    const { desktopKey, phoneKey } = await pairedKeys();

    const envelope = await sealRelayEnvelope(
      desktopKey,
      {
        sender: "desktop",
        relayId: RELAY_ID,
        id: "req_1",
        kind: "response",
        counter: 1,
      },
      { status: 200, body: "{}" },
    );

    const opened = await openRelayEnvelope(phoneKey, envelope, 0, "desktop");

    expect(opened).toEqual({
      ok: true,
      counter: 1,
      plaintext: { status: 200, body: "{}" },
    });
  });

  test("the sealed envelope passes the shared Zod schema and reveals no plaintext", async () => {
    const { phoneKey } = await pairedKeys();
    const secret = "Ada Lovelace applied to Analytical Engines Ltd";

    const envelope = await sealRelayEnvelope(
      phoneKey,
      {
        sender: "phone",
        relayId: RELAY_ID,
        id: "req_2",
        kind: "request",
        counter: 7,
      },
      { method: "GET", path: "/api/v1/today" },
    );

    expect(RelayEnvelopeSchema.parse(envelope).v).toBe(RELAY_PROTOCOL_VERSION);
    expect(JSON.stringify(envelope)).not.toContain("/api/v1/today");
    expect(JSON.stringify(envelope)).not.toContain(secret);
  });

  test("a tampered ciphertext, a changed id, or a changed relay id is refused", async () => {
    const { desktopKey, phoneKey } = await pairedKeys();

    const sealed = await sealRelayEnvelope(
      desktopKey,
      {
        sender: "desktop",
        relayId: RELAY_ID,
        id: "resp_3",
        kind: "response",
        counter: 3,
      },
      { status: 200, body: "ok" },
    );

    const flipped = {
      ...sealed,
      ciphertext: `${sealed.ciphertext.slice(0, -2)}AA`,
    };

    const otherId = { ...sealed, id: "resp_4" };
    const otherRelay = { ...sealed, relayId: "relay_other" };

    expect((await openRelayEnvelope(phoneKey, flipped, 0, "desktop")).ok).toBe(
      false,
    );
    expect((await openRelayEnvelope(phoneKey, otherId, 0, "desktop")).ok).toBe(
      false,
    );
    expect(
      (await openRelayEnvelope(phoneKey, otherRelay, 0, "desktop")).ok,
    ).toBe(false);
  });

  test("a frame from a different pairing cannot be opened", async () => {
    const { desktopKey } = await pairedKeys();
    const stranger = await pairedKeys();

    const sealed = await sealRelayEnvelope(
      desktopKey,
      {
        sender: "desktop",
        relayId: RELAY_ID,
        id: "resp_5",
        kind: "response",
        counter: 1,
      },
      { status: 200, body: "ok" },
    );

    const result = await openRelayEnvelope(
      stranger.phoneKey,
      sealed,
      0,
      "desktop",
    );

    expect(result).toEqual({ ok: false, reason: "authentication" });
  });

  test("a frame reflected back to its own sender fails the tag", async () => {
    const { phoneKey } = await pairedKeys();

    const phoneRequest = await sealRelayEnvelope(
      phoneKey,
      {
        sender: "phone",
        relayId: RELAY_ID,
        id: "req_7",
        kind: "request",
        counter: 2,
      },
      { method: "GET", path: "/api/v1/today" },
    );

    const reflected = await openRelayEnvelope(
      phoneKey,
      phoneRequest,
      0,
      "desktop",
    );

    expect(reflected).toEqual({ ok: false, reason: "authentication" });
  });

  test("a replayed or out-of-order counter is refused", async () => {
    const { desktopKey, phoneKey } = await pairedKeys();

    const sealed = await sealRelayEnvelope(
      desktopKey,
      {
        sender: "desktop",
        relayId: RELAY_ID,
        id: "resp_6",
        kind: "response",
        counter: 5,
      },
      { status: 200, body: "ok" },
    );

    expect(await openRelayEnvelope(phoneKey, sealed, 5, "desktop")).toEqual({
      ok: false,
      reason: "replay",
    });
    expect((await openRelayEnvelope(phoneKey, sealed, 9, "desktop")).ok).toBe(
      false,
    );
    expect((await openRelayEnvelope(phoneKey, sealed, 4, "desktop")).ok).toBe(
      true,
    );
  });

  test("an unknown protocol version is named as a version refusal, never guessed at", () => {
    const parsed = parseRelayEnvelope({
      v: 2,
      relayId: RELAY_ID,
      id: "x",
      kind: "request",
      counter: 1,
      iv: "AAAAAAAAAAAAAAAAAAAAAA",
      ciphertext: "AAAA",
    });

    expect(parsed).toEqual({ ok: false, reason: "version" });
  });

  test("a frame that is not an envelope at all is refused as malformed", () => {
    expect(parseRelayEnvelope({ hello: "world" })).toEqual({
      ok: false,
      reason: "malformed",
    });
    expect(parseRelayEnvelope("not an object")).toEqual({
      ok: false,
      reason: "malformed",
    });
  });

  test("a peer public key that is not a P-256 point is refused before any key is derived", async () => {
    const desktop = await generatePhoneKeyPair();

    const refused = await deriveRelayKey(
      desktop.privateKey,
      "AAAA",
      RELAY_ID,
      generatePairingSecret(),
    )
      .then(() => false)
      .catch(() => true);

    expect(refused).toBe(true);
  });

  test("the private key cannot be exported", async () => {
    const { desktop } = await pairedKeys();

    const exported = await crypto.subtle
      .exportKey("pkcs8", desktop.privateKey)
      .then(() => true)
      .catch(() => false);

    expect(exported).toBe(false);
  });

  test("the 6-digit match code is the same on both screens and changes with the keys", async () => {
    const { desktop, phone } = await pairedKeys();
    const other = await generatePhoneKeyPair();

    const onDesktop = await pairingCode(desktop.publicKey, phone.publicKey);
    const onPhone = await pairingCode(phone.publicKey, desktop.publicKey);

    expect(onDesktop).toMatch(/^\d{6}$/u);
    expect(onPhone).toBe(onDesktop);
    expect(await pairingCode(desktop.publicKey, other.publicKey)).not.toBe(
      onDesktop,
    );
  });

  test("the public key is a 65-byte uncompressed P-256 point, base64url", async () => {
    const { publicKey } = await generatePhoneKeyPair();

    expect(publicKey).toMatch(/^[A-Za-z0-9_-]+$/u);
    expect(Buffer.from(publicKey, "base64url").length).toBe(65);
  });
});

describe("§13 the relay key can be stored and restored", () => {
  test("an extractable key exports to 32 bytes and an imported copy opens the same frames", async () => {
    const desktop = await generatePhoneKeyPair();
    const phone = await generatePhoneKeyPair();
    const secret = generatePairingSecret();

    const original = await deriveRelayKey(
      desktop.privateKey,
      phone.publicKey,
      RELAY_ID,
      secret,
      { extractable: true },
    );

    const exported = await exportRelayKey(original);
    const restored = await importRelayKey(exported);

    const phoneKey = await deriveRelayKey(
      phone.privateKey,
      desktop.publicKey,
      RELAY_ID,
      secret,
    );

    expect(Buffer.from(exported, "base64url").length).toBe(32);

    const sealed = await sealRelayEnvelope(
      restored,
      {
        sender: "desktop",
        relayId: RELAY_ID,
        id: "stored1",
        kind: "response",
        counter: 1,
      },
      { status: 200, body: "{}" },
    );

    expect((await openRelayEnvelope(phoneKey, sealed, 0, "desktop")).ok).toBe(
      true,
    );
  });

  test("a relay key derived without the extractable option cannot be exported", async () => {
    const desktop = await generatePhoneKeyPair();
    const phone = await generatePhoneKeyPair();

    const key = await deriveRelayKey(
      desktop.privateKey,
      phone.publicKey,
      RELAY_ID,
      generatePairingSecret(),
    );

    const exported = await exportRelayKey(key)
      .then(() => true)
      .catch(() => false);

    expect(exported).toBe(false);
  });
});
