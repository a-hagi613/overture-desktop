/**
 * PKCE for the desktop sign-in (`docs/SPEC.md` §11.1).
 *
 * The engine keeps the verifier, sends only its S256 challenge to the server, and proves the verifier when it
 * exchanges the callback code for a device token. The state value is the CSRF check the callback must echo.
 */

/** The random bytes one code verifier (and one state) needs. */
export const VERIFIER_BYTES = 48;
export const STATE_BYTES = 24;

/** Where the random bytes come from; tests pass a deterministic source. */
export type RandomBytes = (length: number) => Uint8Array;

/**
 * The default source: the platform's cryptographic random generator.
 * @param length How many bytes to make.
 * @returns The random bytes.
 */
export const systemRandomBytes: RandomBytes = (length) =>
  globalThis.crypto.getRandomValues(new Uint8Array(length));

/**
 * Encodes bytes as unpadded base64url, the form PKCE uses.
 * @param bytes The raw bytes.
 * @returns The base64url text.
 */
export function base64Url(bytes: Uint8Array): string {
  let text = "";

  for (const byte of bytes) {
    text += String.fromCodePoint(byte);
  }

  return globalThis
    .btoa(text)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/[=]+$/u, "");
}

/**
 * Hashes a verifier into its S256 challenge.
 * @param verifier The code verifier.
 * @returns The base64url SHA-256 digest.
 */
export async function challengeFor(verifier: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(verifier),
  );

  return base64Url(new Uint8Array(digest));
}

/** One PKCE pair and the state that pairs the callback with this attempt. */
export interface PkcePair {
  verifier: string;
  challenge: string;
  state: string;
}

/**
 * Makes a fresh verifier, its challenge and a state value.
 * @param randomBytes The random source, injected by tests.
 * @returns The pair and state.
 */
export async function createPkcePair(
  randomBytes: RandomBytes = systemRandomBytes,
): Promise<PkcePair> {
  const verifier = base64Url(randomBytes(VERIFIER_BYTES));
  const state = base64Url(randomBytes(STATE_BYTES));

  return { challenge: await challengeFor(verifier), state, verifier };
}
