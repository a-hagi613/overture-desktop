/**
 * Unpadded base64url for bytes and text, written without `Buffer` so `shared` also runs in the browser.
 */

const encoder = new TextEncoder();

/**
 * Encodes bytes as unpadded base64url.
 * @param bytes The bytes to encode.
 * @returns The base64url text.
 */
export function toBase64Url(bytes: Uint8Array): string {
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
 * Decodes unpadded base64url. Text that is not base64url yields an empty array, so a caller's length check refuses it.
 * @param text The base64url text.
 * @returns The decoded bytes.
 */
export function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9_-]*$/u.test(text)) {
    return new Uint8Array(0);
  }

  const padded = text.replaceAll("-", "+").replaceAll("_", "/");
  const binary = atob(padded + "=".repeat((4 - (padded.length % 4)) % 4));
  const bytes = new Uint8Array(binary.length);

  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.codePointAt(index) ?? 0;
  }

  return bytes;
}

/**
 * The UTF-8 bytes of a string, for HMAC and digest inputs.
 * @param text The text.
 * @returns Its UTF-8 bytes.
 */
export function utf8(text: string): Uint8Array<ArrayBuffer> {
  return new Uint8Array(encoder.encode(text));
}
