/**
 * Web Push for the phone (`docs/SPEC.md` §13): an `aes128gcm` payload encrypted to the browser's key, sent with a
 * VAPID (ES256) authorization. Ported from Overture's `platform/push/web-push.ts` and trimmed to what the server needs:
 * no Node `Buffer`, a fixed endpoint allowlist, and a single record payload.
 */

import { fromBase64Url, toBase64Url, utf8 } from "@overture/shared/base64url";

import { isAllowedPushEndpoint } from "./endpoint.ts";

/** One Web Push record is 4096 bytes including the trailing padding delimiter. */
const RECORD_SIZE = 4096;
const PUSH_TIMEOUT_MS = 30_000;
const VAPID_TTL_SECONDS = 12 * 60 * 60;
const PUSH_TTL_SECONDS = 24 * 60 * 60;

/** The browser's subscription keys, as the browser reported them. */
export interface PushSubscriptionKeys {
  endpoint: string;
  p256dh: string;
  auth: string;
}

/** The VAPID configuration from the Worker's secrets. */
export interface VapidConfig {
  /** Uncompressed P-256 public point, base64url (65 bytes). */
  publicKey: string;
  /** The P-256 private scalar, base64url (32 bytes). */
  privateKey: string;
  /** A `mailto:` or `https:` contact for the push service. */
  subject: string;
}

/**
 * Concatenates byte arrays.
 * @param parts The parts, in order.
 * @returns One array.
 */
function concat(parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const total = parts.reduce((sum, part) => sum + part.byteLength, 0);
  const joined = new Uint8Array(total);
  let offset = 0;

  for (const part of parts) {
    joined.set(part, offset);
    offset += part.byteLength;
  }

  return joined;
}

/**
 * HKDF-SHA-256 to a fixed length.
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
 * Encrypts one payload to a browser's subscription keys as a single `aes128gcm` record (RFC 8188).
 * @param subscription The browser's keys.
 * @param plaintext The payload text; it must fit one record.
 * @returns The encrypted body.
 */
export async function encryptPushPayload(
  subscription: PushSubscriptionKeys,
  plaintext: string,
): Promise<Uint8Array<ArrayBuffer>> {
  const userAgentKey = fromBase64Url(subscription.p256dh);
  const authSecret = fromBase64Url(subscription.auth);

  const userAgentPublic = await crypto.subtle.importKey(
    "raw",
    userAgentKey,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );

  const ephemeral = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"],
  );

  const ephemeralPublic = new Uint8Array(
    await crypto.subtle.exportKey("raw", ephemeral.publicKey),
  );

  const sharedSecret = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: "ECDH", public: userAgentPublic },
      ephemeral.privateKey,
      256,
    ),
  );

  const keyInfo = concat([
    utf8("WebPush: info\u0000"),
    userAgentKey,
    ephemeralPublic,
  ]);

  const inputKeyMaterial = await hkdf(sharedSecret, authSecret, keyInfo, 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));

  const contentKey = await hkdf(
    inputKeyMaterial,
    salt,
    utf8("Content-Encoding: aes128gcm\u0000"),
    16,
  );

  const nonce = await hkdf(
    inputKeyMaterial,
    salt,
    utf8("Content-Encoding: nonce\u0000"),
    12,
  );

  const record = concat([utf8(plaintext), new Uint8Array([0x02])]);

  if (record.byteLength > RECORD_SIZE) {
    throw new Error("push payload is larger than one record");
  }

  const header = new Uint8Array(16 + 4 + 1 + ephemeralPublic.byteLength);

  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, RECORD_SIZE);
  header[20] = ephemeralPublic.byteLength;
  header.set(ephemeralPublic, 21);

  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: nonce, additionalData: header, tagLength: 128 },
    await crypto.subtle.importKey("raw", contentKey, "AES-GCM", false, [
      "encrypt",
    ]),
    record,
  );

  return concat([header, new Uint8Array(cipher)]);
}

/**
 * Builds the VAPID `authorization` header: an ES256 JWT for the push service's origin, plus the public key.
 * @param endpoint The subscription endpoint.
 * @param config The VAPID configuration.
 * @param nowMs The current time.
 * @returns The header value.
 */
export async function vapidAuthorization(
  endpoint: string,
  config: VapidConfig,
  nowMs: number,
): Promise<string> {
  const header = toBase64Url(
    utf8(JSON.stringify({ alg: "ES256", typ: "JWT" })),
  );

  const claims = toBase64Url(
    utf8(
      JSON.stringify({
        aud: new URL(endpoint).origin,
        exp: Math.floor(nowMs / 1000) + VAPID_TTL_SECONDS,
        sub: config.subject,
      }),
    ),
  );

  const unsigned = `${header}.${claims}`;
  const key = await importSigningKey(config);

  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    key,
    utf8(unsigned),
  );

  return `vapid t=${unsigned}.${toBase64Url(new Uint8Array(signature))}, k=${config.publicKey}`;
}

/**
 * Imports the VAPID private key as a JWK built from the public point and the scalar.
 * @param config The VAPID configuration.
 * @returns The ECDSA signing key.
 */
async function importSigningKey(config: VapidConfig): Promise<CryptoKey> {
  const point = fromBase64Url(config.publicKey);

  if (point.byteLength !== 65 || point[0] !== 4) {
    throw new Error("VAPID public key must be an uncompressed P-256 point");
  }

  return crypto.subtle.importKey(
    "jwk",
    {
      kty: "EC",
      crv: "P-256",
      d: config.privateKey,
      x: toBase64Url(point.subarray(1, 33)),
      y: toBase64Url(point.subarray(33, 65)),
    },
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
}

/**
 * Sends one push. A subscription the push service no longer knows is reported as `gone`, so the caller can drop it.
 * @param subscription The browser's subscription.
 * @param text The payload JSON text.
 * @param config The VAPID configuration.
 * @param nowMs The current time.
 * @returns `ok`, `gone`, or `refused` when the endpoint is not an allowed push service.
 */
export async function sendWebPush(
  subscription: PushSubscriptionKeys,
  text: string,
  config: VapidConfig,
  nowMs: number,
): Promise<"ok" | "gone" | "refused"> {
  if (!isAllowedPushEndpoint(subscription.endpoint)) {
    return "refused";
  }

  const body = await encryptPushPayload(subscription, text);

  const response = await fetch(subscription.endpoint, {
    method: "POST",
    headers: {
      authorization: await vapidAuthorization(
        subscription.endpoint,
        config,
        nowMs,
      ),
      "content-encoding": "aes128gcm",
      "content-type": "application/octet-stream",
      ttl: String(PUSH_TTL_SECONDS),
      urgency: "normal",
    },
    body,
    redirect: "manual",
    signal: AbortSignal.timeout(PUSH_TIMEOUT_MS),
  });

  if (response.status === 404 || response.status === 410) {
    return "gone";
  }

  return response.ok ? "ok" : "refused";
}
