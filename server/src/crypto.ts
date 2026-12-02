/**
 * The cryptographic primitives the server needs: random tokens, SHA-256 hashes, HMAC signatures and PKCE S256.
 *
 * Everything goes through WebCrypto, which the Workers runtime and Bun both provide, so one implementation serves
 * the Worker and the tests. Nothing here logs, and no raw token is ever written to the database (`§14.2`, §16).
 */

import { z } from "zod";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** A value that may cross the signed-payload boundary: JSON, and nothing richer. */
export type JsonPayload =
  | string
  | number
  | boolean
  | null
  | JsonPayload[]
  | { [key: string]: JsonPayload };

const jsonPayloadSchema: z.ZodType<JsonPayload> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(jsonPayloadSchema),
    z.record(z.string(), jsonPayloadSchema),
  ]),
);

/**
 * Encodes bytes as unpadded base64url, the form cookies, PKCE and opaque tokens use.
 * @param bytes The bytes to encode.
 * @returns The base64url text.
 */
export function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";

  for (const byte of bytes) {
    binary += String.fromCodePoint(byte);
  }

  return btoa(binary)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/[=]+$/u, "");
}

/**
 * Decodes unpadded base64url text.
 * @param text The base64url text.
 * @returns The decoded bytes, or null when the text is not base64url.
 */
export function base64UrlDecode(text: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]*$/u.test(text)) {
    return null;
  }

  const padded = text.replaceAll("-", "+").replaceAll("_", "/");

  const padding =
    padded.length % 4 === 0 ? "" : "=".repeat(4 - (padded.length % 4));

  try {
    const binary = atob(`${padded}${padding}`);
    const bytes = new Uint8Array(binary.length);

    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.codePointAt(index) ?? 0;
    }

    return bytes;
  } catch {
    return null;
  }
}

/**
 * A fresh random token, base64url encoded.
 * @param byteLength How much entropy to draw.
 * @returns The token.
 */
export function randomToken(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);

  crypto.getRandomValues(bytes);

  return base64UrlEncode(bytes);
}

/**
 * SHA-256 in unpadded base64url.
 * @param text The text to hash.
 * @returns The digest.
 */
export async function sha256Base64Url(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(text));

  return base64UrlEncode(new Uint8Array(digest));
}

/**
 * SHA-256 in lowercase hex, the form the `token_hash` and invite lookups use.
 * @param text The text to hash.
 * @returns The digest.
 */
export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(text));
  let hex = "";

  for (const byte of new Uint8Array(digest)) {
    hex += byte.toString(16).padStart(2, "0");
  }

  return hex;
}

/**
 * PKCE S256: the challenge for a verifier (`RFC 7636`).
 * @param verifier The verifier the engine keeps.
 * @returns The base64url challenge.
 */
export async function pkceChallenge(verifier: string): Promise<string> {
  return await sha256Base64Url(verifier);
}

/**
 * Compares two strings without leaking their difference through an early exit.
 * @param left One value.
 * @param right The other value.
 * @returns True when they are byte-for-byte equal.
 */
export function constantTimeEqual(left: string, right: string): boolean {
  if (left.length !== right.length) {
    return false;
  }

  let difference = 0;

  for (let index = 0; index < left.length; index += 1) {
    difference += Math.abs(
      (left.codePointAt(index) ?? 0) - (right.codePointAt(index) ?? 0),
    );
  }

  return difference === 0;
}

async function hmacKey(secret: string): Promise<CryptoKey> {
  return await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

/**
 * Parses JSON text into the server's JSON value type.
 * @param text The JSON text.
 * @returns The parsed value, or null when the text is not JSON.
 */
export function parseJsonPayload(text: string): JsonPayload | null {
  let parsed: unknown;

  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }

  const parsedPayload = jsonPayloadSchema.safeParse(parsed);

  return parsedPayload.success ? parsedPayload.data : null;
}

/**
 * Signs an arbitrary JSON payload with HMAC-SHA-256.
 * @param secret The signing secret (`BETTER_AUTH_SECRET`).
 * @param payload The JSON payload.
 * @returns `base64url(json).base64url(signature)`.
 */
export async function signPayload(
  secret: string,
  payload: JsonPayload,
): Promise<string> {
  const body = base64UrlEncode(encoder.encode(JSON.stringify(payload)));

  const signature = await crypto.subtle.sign(
    "HMAC",
    await hmacKey(secret),
    encoder.encode(body),
  );

  return `${body}.${base64UrlEncode(new Uint8Array(signature))}`;
}

/**
 * Verifies and decodes a payload signed by `signPayload`.
 * @param secret The signing secret.
 * @param token The signed value.
 * @returns The parsed JSON payload, or null when the signature or shape is wrong.
 */
export async function verifyPayload(
  secret: string,
  token: string,
): Promise<JsonPayload | null> {
  const dot = token.lastIndexOf(".");

  if (dot <= 0) {
    return null;
  }

  const body = token.slice(0, dot);
  const signature = base64UrlDecode(token.slice(dot + 1));

  if (signature === null) {
    return null;
  }

  const valid = await crypto.subtle.verify(
    "HMAC",
    await hmacKey(secret),
    signature,
    encoder.encode(body),
  );

  if (!valid) {
    return null;
  }

  const bytes = base64UrlDecode(body);

  if (bytes === null) {
    return null;
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(decoder.decode(bytes));
  } catch {
    return null;
  }

  const parsedPayload = jsonPayloadSchema.safeParse(parsed);

  return parsedPayload.success ? parsedPayload.data : null;
}
