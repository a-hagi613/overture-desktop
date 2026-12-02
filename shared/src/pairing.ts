/**
 * Pairing for the phone (`docs/SPEC.md` §13).
 *
 * The desktop shows a QR code holding the relay id, its public key and a one-time pairing secret. Only a phone that
 * scanned the QR knows the secret. The server stores a verifier of the secret, never the secret: the phone proves it
 * scanned the QR by revealing an auth key derived from the secret, and the server checks that key against the stored
 * verifier. The relay key mixes the secret in (`deriveRelayKey`), so even a server that relays both public keys
 * cannot derive it.
 */

import { z } from "zod";

import { fromBase64Url, toBase64Url, utf8 } from "./base64url.ts";

/** The only QR payload version this build writes and accepts. */
export const PAIRING_QR_VERSION = 1;

/** HMAC label that turns the pairing secret into the auth key. */
const AUTH_LABEL = "overture-pair-auth-v1";

/** The payload carried by the QR code. */
export const PairingQrSchema = z.object({
  v: z.literal(PAIRING_QR_VERSION),
  relayId: z.string().min(1).max(128),
  desktopPublicKey: z.string().min(1).max(512),
  pairingSecret: z.string().min(43).max(64),
});

export type PairingQrPayload = z.infer<typeof PairingQrSchema>;

/**
 * Makes a fresh one-time pairing secret: 256 random bits, base64url.
 * @returns The secret text, to show only in the QR code.
 */
export function generatePairingSecret(): string {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
}

/**
 * The auth key a phone reveals to the server: HMAC-SHA-256 of a fixed label keyed with the pairing secret.
 * @param pairingSecret The secret from the QR code.
 * @returns The auth key, base64url.
 */
export async function authKeyOf(pairingSecret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    utf8(pairingSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );

  const mac = await crypto.subtle.sign("HMAC", key, utf8(AUTH_LABEL));

  return toBase64Url(new Uint8Array(mac));
}

/**
 * The verifier the server stores: SHA-256 of the auth key. A stolen database yields verifiers, not auth keys.
 * @param authKey The auth key, base64url.
 * @returns The verifier, base64url.
 */
export async function verifierOf(authKey: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", fromBase64Url(authKey));

  return toBase64Url(new Uint8Array(digest));
}

/**
 * Whether a presented auth key matches the stored verifier, compared in constant time.
 * @param authKey The auth key the phone revealed.
 * @param verifier The verifier the server stored.
 * @returns True only when the key and the verifier match.
 */
export async function verifierMatches(
  authKey: string,
  verifier: string,
): Promise<boolean> {
  const expected = utf8(await verifierOf(authKey));
  const stored = utf8(verifier);

  if (expected.length !== stored.length) {
    return false;
  }

  let equal = true;

  for (let index = 0; index < expected.length; index += 1) {
    if (expected[index] !== stored[index]) {
      equal = false;
    }
  }

  return equal;
}

/**
 * Encodes a QR payload as one base64url string, the text the QR code carries.
 * @param payload The relay id, desktop public key and pairing secret.
 * @returns The base64url text.
 */
export function encodePairingQr(payload: Omit<PairingQrPayload, "v">): string {
  return toBase64Url(
    utf8(
      JSON.stringify({
        v: PAIRING_QR_VERSION,
        relayId: payload.relayId,
        desktopPublicKey: payload.desktopPublicKey,
        pairingSecret: payload.pairingSecret,
      }),
    ),
  );
}

/**
 * Parses the text a phone read from the QR code. Anything that is not a known version is refused.
 * @param text The base64url text from the QR code.
 * @returns The payload, or a refusal.
 */
export function parsePairingQr(
  text: string,
): { ok: true; payload: PairingQrPayload } | { ok: false } {
  const bytes = fromBase64Url(text);

  if (bytes.length === 0) {
    return { ok: false };
  }

  let json: unknown;

  try {
    json = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return { ok: false };
  }

  const parsed = PairingQrSchema.safeParse(json);

  return parsed.success ? { ok: true, payload: parsed.data } : { ok: false };
}

/**
 * The six-digit code both screens show, so the person can confirm they are looking at the same pairing (`docs/SPEC.md`
 * §13). It is a digest of both public keys in a fixed order, so the desktop and the phone compute the same code.
 * @param desktopPublicKey The desktop's public key, base64url.
 * @param phonePublicKey The phone's public key, base64url.
 * @returns Six digits, zero-padded.
 */
export async function confirmationCodeOf(
  desktopPublicKey: string,
  phonePublicKey: string,
): Promise<string> {
  const ordered = [desktopPublicKey, phonePublicKey].toSorted().join(".");
  const digest = await crypto.subtle.digest("SHA-256", utf8(ordered));
  const value = new DataView(digest).getUint32(0) % 1_000_000;

  return String(value).padStart(6, "0");
}
