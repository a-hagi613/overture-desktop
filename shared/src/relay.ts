/**
 * The encrypted relay envelope used by the phone (`docs/SPEC.md` §13).
 *
 * The phone and the desktop derive one AEAD key from ECDH P-256 → HKDF-SHA-256. Every relayed request and
 * response travels as one envelope; the server forwards the bytes and can read none of them.
 */

import { z } from "zod";

/** The only envelope version this build writes and accepts. */
export const RELAY_PROTOCOL_VERSION = 1;

export const RelayFrameKindSchema = z.enum([
  "request",
  "response",
  "ping",
  "pong",
]);

export const RelayEnvelopeSchema = z.object({
  /** Protocol version; an unknown version is refused, never guessed at. */
  v: z.literal(RELAY_PROTOCOL_VERSION),
  /** The relay pairing id the server routes by: opaque to the server. */
  relayId: z.string().min(1).max(128),
  /** Random per-envelope id; the response carries the same id. */
  id: z.string().min(1).max(128),
  kind: RelayFrameKindSchema,
  /** Monotonic per-pairing counter, part of the additional authenticated data. */
  counter: z.number().int().nonnegative(),
  /** AES-GCM nonce, base64url, 12 bytes once decoded. */
  iv: z.string().min(16).max(64),
  /** AES-GCM ciphertext with its tag, base64url. */
  ciphertext: z.string().min(1),
});

export type RelayEnvelope = z.infer<typeof RelayEnvelopeSchema>;

/** The plaintext of a relayed request: the desktop answers only the phone allow-list (`§15`). */
export const RelayRequestSchema = z.object({
  method: z.enum(["GET"]),
  /** A path from `PHONE_ALLOWED_REQUESTS`; anything else is refused before the handler runs. */
  path: z.string().min(1),
});

export type RelayRequest = z.infer<typeof RelayRequestSchema>;

/** The plaintext of a relayed response: a JSON body the phone renders read-only. */
export const RelayResponseSchema = z.object({
  status: z.number().int().min(100).max(599),
  body: z.string(),
});

export type RelayResponse = z.infer<typeof RelayResponseSchema>;

/** What the server's RelayDO may check without a key: routing ids, sizes and the version. */
export const RELAY_MAX_FRAME_BYTES = 64 * 1024;

/**
 * A base64url string's decoded size, rounded up.
 * @param value The base64url text.
 * @returns Its size in bytes.
 */
function decodedBytes(value: string): number {
  return Math.ceil((value.length * 3) / 4);
}

/**
 * Whether the server should forward the envelope bytes. The server reads no plaintext; this is only the routing
 * and denial-of-service bound it enforces before forwarding.
 * @param envelope A frame the server received.
 * @returns True when the frame is well formed and small enough to forward.
 */
export function isForwardableRelayFrame(envelope: RelayEnvelope): boolean {
  const bytes =
    decodedBytes(envelope.iv) +
    decodedBytes(envelope.ciphertext) +
    envelope.relayId.length +
    envelope.id.length;

  return bytes <= RELAY_MAX_FRAME_BYTES;
}
