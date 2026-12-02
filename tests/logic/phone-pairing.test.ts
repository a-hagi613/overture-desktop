import { describe, expect, test } from "bun:test";

import {
  authKeyOf,
  generatePairingSecret,
  parsePairingQr,
  encodePairingQr,
  verifierOf,
  verifierMatches,
} from "@overture/shared/pairing";
import {
  deriveRelayKey,
  generatePhoneKeyPair,
  openRelayEnvelope,
  sealRelayEnvelope,
} from "@overture/shared/phone-crypto";

const RELAY_ID = "relay_pair_0001";

describe("pairing secret and verifier (§13)", () => {
  test("the pairing secret is 256 random bits, base64url, and never repeats", () => {
    const first = generatePairingSecret();
    const second = generatePairingSecret();

    expect(first).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    expect(first).not.toBe(second);
  });

  test("the server stores only a verifier: the phone's auth key matches it, a wrong key does not", async () => {
    const secret = generatePairingSecret();
    const authKey = await authKeyOf(secret);
    const verifier = await verifierOf(authKey);

    expect(await verifierMatches(authKey, verifier)).toBe(true);
    expect(
      await verifierMatches(await authKeyOf(generatePairingSecret()), verifier),
    ).toBe(false);
  });

  test("the verifier does not reveal the secret or the auth key", async () => {
    const secret = generatePairingSecret();
    const authKey = await authKeyOf(secret);
    const verifier = await verifierOf(authKey);

    expect(verifier).not.toBe(authKey);
    expect(verifier).not.toContain(secret);
  });
});

describe("pairing QR payload (§13)", () => {
  test("round-trips the relay id, desktop public key and pairing secret", async () => {
    const desktop = await generatePhoneKeyPair();
    const secret = generatePairingSecret();

    const text = encodePairingQr({
      relayId: RELAY_ID,
      desktopPublicKey: desktop.publicKey,
      pairingSecret: secret,
    });

    expect(parsePairingQr(text)).toEqual({
      ok: true,
      payload: {
        v: 1,
        relayId: RELAY_ID,
        desktopPublicKey: desktop.publicKey,
        pairingSecret: secret,
      },
    });
  });

  test("a QR of another version or garbage is refused", () => {
    expect(parsePairingQr("not a pairing code").ok).toBe(false);
    expect(
      parsePairingQr(
        Buffer.from(JSON.stringify({ v: 9, relayId: RELAY_ID })).toString(
          "base64url",
        ),
      ).ok,
    ).toBe(false);
  });
});

describe("the relay key depends on the pairing secret", () => {
  test("both sides with the same secret agree; a different secret cannot open the frame", async () => {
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

    const wrongKey = await deriveRelayKey(
      phone.privateKey,
      desktop.publicKey,
      RELAY_ID,
      generatePairingSecret(),
    );

    const sealed = await sealRelayEnvelope(
      desktopKey,
      {
        sender: "desktop",
        relayId: RELAY_ID,
        id: "r1",
        kind: "response",
        counter: 1,
      },
      { status: 200, body: "ok" },
    );

    expect((await openRelayEnvelope(phoneKey, sealed, 0, "desktop")).ok).toBe(
      true,
    );
    expect((await openRelayEnvelope(wrongKey, sealed, 0, "desktop")).ok).toBe(
      false,
    );
  });
});
