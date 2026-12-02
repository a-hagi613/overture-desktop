/**
 * End-to-end crypto for the phone relay (`docs/SPEC.md` §13).
 *
 * The phone and the desktop each make a P-256 key pair. They exchange public keys, run ECDH, and feed the shared
 * secret through HKDF-SHA-256 into one AES-256-GCM key. Every relayed frame is sealed with that key; the
 * `RelayDO` on the server forwards the bytes and cannot open them. The additional authenticated data binds each
 * frame to its version, relay id, frame id, kind and counter, so the server cannot re-route or re-label a frame
 * without the tag failing.
 *
 * Only WebCrypto is used, so the same code runs in Bun, a browser and a Cloudflare Worker. Nothing here touches
 * the network, the filesystem or the clock: the caller supplies the counter and keeps the replay state.
 */

import { z } from "zod";

import { fromBase64Url, toBase64Url } from "./base64url.ts";
import {
  RELAY_PROTOCOL_VERSION,
  RelayEnvelopeSchema,
  RelayRequestSchema,
  RelayResponseSchema,
} from "./relay.ts";
import type { RelayEnvelope, RelayRequest, RelayResponse } from "./relay.ts";

const encoder = new TextEncoder();

/**
 * The pairing secret as the bytes HKDF mixes in. It must decode to 32 bytes, so a short or malformed secret is refused.
 * @param pairingSecret The base64url secret from the QR code.
 * @returns Its 32 decoded bytes.
 */
function pairingSecretBytes(pairingSecret: string): Uint8Array<ArrayBuffer> {
  const bytes = fromBase64Url(pairingSecret);

  if (bytes.length !== 32) {
    throw new Error("pairing secret must be 32 bytes");
  }

  return bytes;
}

/** The frame kinds a header may carry. */
type RelayFrameKind = RelayEnvelope["kind"];

/** Any JSON value a peer may send over the wire. It is parsed before use, never trusted. */
export type WireJson =
  string | number | boolean | null | WireJson[] | { [key: string]: WireJson };

/** Which side of the pairing sealed a frame. Both sides share one key, so the sender is bound into the tag. */
export type RelaySender = "phone" | "desktop";

/** What a frame may carry in plaintext: a phone request or the desktop's answer to one. */
export type RelayPayload = RelayRequest | RelayResponse;

const RelayPayloadSchema = z.union([RelayRequestSchema, RelayResponseSchema]);

/** HKDF `info` label: binds the derived key to this protocol and version. */
const HKDF_INFO = encoder.encode(`overture-relay-v${RELAY_PROTOCOL_VERSION}`);

/** AES-GCM nonce length in bytes (96-bit, the only size this protocol uses). */
const NONCE_BYTES = 12;

/** An uncompressed P-256 point is 0x04 followed by X and Y: 65 bytes. */
const PUBLIC_KEY_BYTES = 65;

/** Reads only the version field, so an envelope from another protocol version can be named as such. */
const VersionProbeSchema = z.looseObject({ v: z.number() });

/** A pair of key halves the phone and the desktop exchange once, at pairing. */
export interface PhoneKeyPair {
  /** Non-extractable private half; never leaves the device that made it. */
  privateKey: CryptoKey;
  /** The public point, base64url, safe to show in a QR code or send to the server. */
  publicKey: string;
}

/** What the sealing side tells the envelope about itself; all of it is authenticated, none of it is secret. */
export interface RelayFrameHeader {
  sender: RelaySender;
  relayId: string;
  id: string;
  kind: RelayFrameKind;
  counter: number;
}

/** Why an envelope was refused. A refused frame never yields plaintext. */
export type RelayRefusal =
  "malformed" | "version" | "replay" | "authentication" | "payload";

/** The outcome of opening an envelope. */
export type OpenRelayResult =
  | { ok: true; counter: number; plaintext: RelayPayload }
  | { ok: false; reason: RelayRefusal };

const publicKeySchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]+$/u)
  .refine((text) => fromBase64Url(text).length === PUBLIC_KEY_BYTES, {
    message: "public key must be a 65-byte P-256 point",
  });

/**
 * Makes a P-256 key pair for one side of a pairing.
 * @returns The private key (non-extractable) and the base64url public point.
 */
export async function generatePhoneKeyPair(): Promise<PhoneKeyPair> {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    false,
    ["deriveBits"],
  );

  const raw = new Uint8Array(
    await crypto.subtle.exportKey("raw", pair.publicKey),
  );

  return {
    privateKey: pair.privateKey,
    publicKey: toBase64Url(raw),
  };
}

/**
 * Derives the AES-256-GCM relay key from our private key and the peer's public key.
 * Both sides get the same key. The relay id is the HKDF salt, so a key derived for one pairing is useless for another.
 * @param privateKey Our ECDH private key.
 * @param peerPublicKey The peer's base64url public point.
 * @param relayId The pairing's relay id.
 * @param pairingSecret The one-time secret from the QR code. It is mixed into the key material, so only the device
 *   that scanned the QR can derive the key, even if the server relayed both public keys.
 * @param options Set `extractable` only when the key must be stored as raw bytes; the default keeps it non-extractable.
 * @returns A non-extractable AES-GCM key usable for encrypt and decrypt.
 */
export async function deriveRelayKey(
  privateKey: CryptoKey,
  peerPublicKey: string,
  relayId: string,
  pairingSecret: string,
  options: { extractable?: boolean } = {},
): Promise<CryptoKey> {
  const peerRaw = publicKeySchema.parse(peerPublicKey);

  const peer = await crypto.subtle.importKey(
    "raw",
    fromBase64Url(peerRaw),
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );

  const shared = await crypto.subtle.deriveBits(
    { name: "ECDH", public: peer },
    privateKey,
    256,
  );

  const keyMaterial = new Uint8Array(
    shared.byteLength + pairingSecretBytes(pairingSecret).length,
  );

  keyMaterial.set(new Uint8Array(shared), 0);
  keyMaterial.set(pairingSecretBytes(pairingSecret), shared.byteLength);

  const hkdfKey = await crypto.subtle.importKey(
    "raw",
    keyMaterial,
    "HKDF",
    false,
    ["deriveKey"],
  );

  return crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: encoder.encode(relayId),
      info: HKDF_INFO,
    },
    hkdfKey,
    { name: "AES-GCM", length: 256 },
    options.extractable ?? false,
    ["encrypt", "decrypt"],
  );
}

/**
 * The additional authenticated data: every header field, in a fixed order, so a change to any of them breaks the tag.
 * @param header The frame header.
 * @returns The AAD bytes.
 */
function headerAad(header: RelayFrameHeader): Uint8Array<ArrayBuffer> {
  return encoder.encode(
    JSON.stringify([
      RELAY_PROTOCOL_VERSION,
      header.sender,
      header.relayId,
      header.id,
      header.kind,
      header.counter,
    ]),
  );
}

/**
 * The I/O boundary for a frame received from the wire: parses untrusted input into an envelope or names why not.
 * @param input The raw JSON value received.
 * @returns The parsed envelope, or the refusal reason.
 */
export function parseRelayEnvelope(
  input: WireJson,
): { ok: true; envelope: RelayEnvelope } | { ok: false; reason: RelayRefusal } {
  const parsed = RelayEnvelopeSchema.safeParse(input);

  if (parsed.success) {
    return { ok: true, envelope: parsed.data };
  }

  const probe = VersionProbeSchema.safeParse(input);
  const wrongVersion = probe.success && probe.data.v !== RELAY_PROTOCOL_VERSION;

  return { ok: false, reason: wrongVersion ? "version" : "malformed" };
}

/**
 * Seals one payload into a relay envelope.
 * @param key The pairing's relay key.
 * @param header Routing and ordering fields, authenticated but not encrypted.
 * @param payload The request or response to hide from the server.
 * @returns The envelope the server may forward.
 */
export async function sealRelayEnvelope(
  key: CryptoKey,
  header: RelayFrameHeader,
  payload: RelayPayload,
): Promise<RelayEnvelope> {
  const iv = crypto.getRandomValues(new Uint8Array(NONCE_BYTES));

  const sealed = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: headerAad(header) },
    key,
    encoder.encode(JSON.stringify(payload)),
  );

  return RelayEnvelopeSchema.parse({
    v: RELAY_PROTOCOL_VERSION,
    relayId: header.relayId,
    id: header.id,
    kind: header.kind,
    counter: header.counter,
    iv: toBase64Url(iv),
    ciphertext: toBase64Url(new Uint8Array(sealed)),
  });
}

/**
 * Opens one parsed envelope, refusing a replay, a tampered frame, or a payload outside the relay schemas.
 * @param key The pairing's relay key.
 * @param envelope An envelope that already passed `parseRelayEnvelope`.
 * @param lastCounter The highest counter already accepted for this pairing; the frame must be strictly above it.
 * @param sender The side this frame must have come from. A frame our own side sealed, reflected back to us, fails the tag.
 * @returns The plaintext and counter on success, or a reason with no plaintext.
 */
export async function openRelayEnvelope(
  key: CryptoKey,
  envelope: RelayEnvelope,
  lastCounter: number,
  sender: RelaySender,
): Promise<OpenRelayResult> {
  if (envelope.counter <= lastCounter) {
    return { ok: false, reason: "replay" };
  }

  const iv = fromBase64Url(envelope.iv);

  if (iv.length !== NONCE_BYTES) {
    return { ok: false, reason: "malformed" };
  }

  let plainBytes: ArrayBuffer;

  try {
    plainBytes = await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv,
        additionalData: headerAad({ ...envelope, sender }),
      },
      key,
      fromBase64Url(envelope.ciphertext),
    );
  } catch {
    return { ok: false, reason: "authentication" };
  }

  const payload = parseDecryptedPayload(new TextDecoder().decode(plainBytes));

  if (!payload.ok) {
    return { ok: false, reason: "payload" };
  }

  return { ok: true, counter: envelope.counter, plaintext: payload.value };
}

/**
 * Parses decrypted text against the relay payload schemas. A frame that decrypts but is not a relay payload is refused.
 * @param text The decrypted JSON text.
 * @returns The payload, or a failure.
 */
function parseDecryptedPayload(
  text: string,
): { ok: true; value: RelayPayload } | { ok: false } {
  let json: unknown;

  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false };
  }

  const parsed = RelayPayloadSchema.safeParse(json);

  return parsed.success ? { ok: true, value: parsed.data } : { ok: false };
}

/**
 * The 6-digit code both screens show after pairing (`docs/SPEC.md` §13). The user compares them; a match means no
 * one sat in the middle and swapped keys. The two public keys are sorted first, so both sides compute the same code.
 * @param ourPublicKey Our base64url public point.
 * @param theirPublicKey The peer's base64url public point.
 * @returns Six decimal digits, zero-padded.
 */
export async function pairingCode(
  ourPublicKey: string,
  theirPublicKey: string,
): Promise<string> {
  const [first, second] = [
    publicKeySchema.parse(ourPublicKey),
    publicKeySchema.parse(theirPublicKey),
  ].toSorted();

  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", encoder.encode(`${first}.${second}`)),
  );

  const value = new DataView(digest.buffer, digest.byteOffset, 4).getUint32(0);

  return String(value % 1_000_000).padStart(6, "0");
}

/**
 * Exports a relay key's raw bytes so the engine can store it, sealed. Only a key derived with `extractable` can be
 * exported; any other key refuses, so a key is never copied out by accident.
 * @param key The relay key.
 * @returns The 32 key bytes, base64url.
 */
export async function exportRelayKey(key: CryptoKey): Promise<string> {
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", key));

  return toBase64Url(raw);
}

/**
 * Restores a stored relay key. It is imported non-extractable again, since nothing needs to copy it after this.
 * @param text The 32 key bytes, base64url, as `exportRelayKey` wrote them.
 * @returns The relay key.
 */
export async function importRelayKey(text: string): Promise<CryptoKey> {
  const bytes = fromBase64Url(text);

  if (bytes.length !== 32) {
    throw new Error("a stored relay key must be 32 bytes");
  }

  return crypto.subtle.importKey("raw", bytes, { name: "AES-GCM" }, false, [
    "encrypt",
    "decrypt",
  ]);
}
