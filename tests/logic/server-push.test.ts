import { describe, expect, test } from "bun:test";
import { z } from "zod";

import { isAllowedPushEndpoint } from "@overture/server/push/endpoint";
import { pushMessageFor } from "@overture/server/push/message";
import {
  encryptPushPayload,
  vapidAuthorization,
} from "@overture/server/push/web-push";
import { fromBase64Url, toBase64Url, utf8 } from "@overture/shared/base64url";

const enc = new TextEncoder();

const ClaimsSchema = z.object({ aud: z.string(), sub: z.string() });

/**
 * HKDF-SHA-256 to a fixed length, written separately from the sender so the test does not share its code.
 * @param input The input keying material.
 * @param salt The salt.
 * @param info The context label.
 * @param length The output length in bytes.
 * @returns The derived bytes.
 */
async function hkdf(
  input: Uint8Array<ArrayBuffer>,
  salt: Uint8Array<ArrayBuffer>,
  info: Uint8Array<ArrayBuffer>,
  length: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const key = await crypto.subtle.importKey("raw", input, "HKDF", false, [
    "deriveBits",
  ]);

  const bits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt, info },
    key,
    length * 8,
  );

  return new Uint8Array(bits);
}

/**
 * Decrypts one aes128gcm record the way a browser does.
 * @param body The encrypted body.
 * @param uaPrivate The browser's private key.
 * @param uaPublicRaw The browser's public point.
 * @param authSecret The browser's auth secret.
 * @returns The plaintext text.
 */
async function browserDecrypt(
  body: Uint8Array<ArrayBuffer>,
  uaPrivate: CryptoKey,
  uaPublicRaw: Uint8Array<ArrayBuffer>,
  authSecret: Uint8Array<ArrayBuffer>,
): Promise<string> {
  const salt = body.slice(0, 16);
  const idLength = body.at(20) ?? 0;
  const ephemeralRaw = body.slice(21, 21 + idLength);
  const header = body.slice(0, 21 + idLength);

  const ephemeral = await crypto.subtle.importKey(
    "raw",
    ephemeralRaw,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );

  const shared = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: "ECDH", public: ephemeral },
      uaPrivate,
      256,
    ),
  );

  const keyInfo = new Uint8Array([
    ...enc.encode("WebPush: info\u0000"),
    ...uaPublicRaw,
    ...ephemeralRaw,
  ]);

  const ikm = await hkdf(shared, authSecret, keyInfo, 32);

  const cek = await hkdf(
    ikm,
    salt,
    enc.encode("Content-Encoding: aes128gcm\u0000"),
    16,
  );

  const nonce = await hkdf(
    ikm,
    salt,
    enc.encode("Content-Encoding: nonce\u0000"),
    12,
  );

  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, [
    "decrypt",
  ]);

  const plain = new Uint8Array(
    await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: nonce, additionalData: header, tagLength: 128 },
      key,
      body.slice(header.length),
    ),
  );

  expect(plain.at(-1)).toBe(0x02);

  return new TextDecoder().decode(plain.slice(0, -1));
}

/**
 * Makes a browser-side key pair and its public point and auth secret, as a push subscription holds them.
 * @returns The private key, the public point, and the auth secret.
 */
async function browserKeys() {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"],
  );

  const publicRaw = new Uint8Array(
    await crypto.subtle.exportKey("raw", pair.publicKey),
  );

  const authSecret = crypto.getRandomValues(new Uint8Array(16));

  return { privateKey: pair.privateKey, publicRaw, authSecret };
}

describe("§13 push endpoints", () => {
  test("only https endpoints on the known push services are called", () => {
    expect(
      isAllowedPushEndpoint("https://fcm.googleapis.com/fcm/send/abc"),
    ).toBe(true);
    expect(isAllowedPushEndpoint("https://web.push.apple.com/x")).toBe(true);
    expect(isAllowedPushEndpoint("http://fcm.googleapis.com/x")).toBe(false);
    expect(isAllowedPushEndpoint("https://evil.example/x")).toBe(false);
    expect(
      isAllowedPushEndpoint("https://fcm.googleapis.com.evil.example/x"),
    ).toBe(false);
    expect(isAllowedPushEndpoint("https://169.254.169.254/latest")).toBe(false);
    expect(isAllowedPushEndpoint("https://user:pw@fcm.googleapis.com/x")).toBe(
      false,
    );
    expect(isAllowedPushEndpoint("https://fcm.googleapis.com:8443/x")).toBe(
      false,
    );
    expect(isAllowedPushEndpoint("not a url")).toBe(false);
  });
});

describe("§13 push messages carry counts only", () => {
  test("the title and body name the kind and count, never a company or job", () => {
    expect(pushMessageFor("ready", 1)).toEqual({
      title: "Overture",
      body: "1 new card",
    });
    expect(pushMessageFor("ready", 3)).toEqual({
      title: "Overture",
      body: "3 new cards",
    });
    expect(pushMessageFor("needs_you", 2).body).toBe("2 applications need you");
    expect(JSON.stringify(pushMessageFor("submitted", 5))).not.toMatch(
      /(?<org>Inc|Ltd|Corp)|Engineer|Analyst/u,
    );
  });
});

describe("§13 Web Push encryption (aes128gcm, RFC 8188)", () => {
  test("a browser decrypts exactly the payload the server encrypted", async () => {
    const ua = await browserKeys();
    const payload = JSON.stringify({ title: "Overture", body: "3 new cards" });

    const body = await encryptPushPayload(
      {
        endpoint: "https://fcm.googleapis.com/x",
        p256dh: toBase64Url(ua.publicRaw),
        auth: toBase64Url(ua.authSecret),
      },
      payload,
    );

    expect(
      await browserDecrypt(body, ua.privateKey, ua.publicRaw, ua.authSecret),
    ).toBe(payload);
  });

  test("a payload larger than one record is refused", async () => {
    const ua = await browserKeys();

    const refused = await encryptPushPayload(
      {
        endpoint: "https://fcm.googleapis.com/x",
        p256dh: toBase64Url(ua.publicRaw),
        auth: toBase64Url(ua.authSecret),
      },
      "x".repeat(5000),
    )
      .then(() => false)
      .catch(() => true);

    expect(refused).toBe(true);
  });
});

describe("§13 VAPID authorization", () => {
  test("the JWT is signed by the VAPID key, names the push origin and carries the subject", async () => {
    const pair = await crypto.subtle.generateKey(
      { name: "ECDSA", namedCurve: "P-256" },
      true,
      ["sign", "verify"],
    );

    const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);

    const publicRaw = new Uint8Array(
      await crypto.subtle.exportKey("raw", pair.publicKey),
    );

    const config = {
      publicKey: toBase64Url(publicRaw),
      privateKey: jwk.d ?? "",
      subject: "mailto:ops@example.test",
    };

    const header = await vapidAuthorization(
      "https://fcm.googleapis.com/fcm/send/abc",
      config,
      Date.UTC(2026, 11, 2),
    );

    const token = header.replace(/^vapid t=/u, "").split(", k=")[0] ?? "";
    const [head = "", claims = "", signature = ""] = token.split(".");

    const parsed = ClaimsSchema.parse(
      JSON.parse(new TextDecoder().decode(fromBase64Url(claims))),
    );

    expect(parsed).toEqual({
      aud: "https://fcm.googleapis.com",
      sub: "mailto:ops@example.test",
    });
    expect(
      await crypto.subtle.verify(
        { name: "ECDSA", hash: "SHA-256" },
        pair.publicKey,
        fromBase64Url(signature),
        utf8(`${head}.${claims}`),
      ),
    ).toBe(true);
  });
});
