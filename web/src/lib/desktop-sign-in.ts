/**
 * Google sign-in for the desktop app (`docs/SPEC.md` §11.1): the system browser signs the user in, and the shell
 * receives the code on a loopback port. The UI only builds the PKCE sign-in URL and asks the server who is signed in.
 */

import { useQuery } from "@tanstack/react-query";

import { DESKTOP_SIGN_IN_PATH, MeResponseSchema } from "@overture/shared";

import { readConfig, serverClient } from "./engine.ts";
import { EngineApiError } from "./engine-client.ts";

const VERIFIER_BYTES = 48;
const STATE_BYTES = 24;

/**
 * Encodes bytes as base64url, the form PKCE uses.
 * @param bytes The raw bytes.
 * @returns The unpadded base64url text.
 */
function base64Url(bytes: Uint8Array): string {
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
 * Makes the PKCE pair: a random verifier and its S256 challenge, plus a state value.
 * @returns The verifier (kept by the shell), the challenge (sent to the server) and the state.
 */
export async function makePkcePair(): Promise<{
  verifier: string;
  challenge: string;
  state: string;
}> {
  const verifier = base64Url(
    globalThis.crypto.getRandomValues(new Uint8Array(VERIFIER_BYTES)),
  );

  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(verifier),
  );

  const state = base64Url(
    globalThis.crypto.getRandomValues(new Uint8Array(STATE_BYTES)),
  );

  return { verifier, challenge: base64Url(new Uint8Array(digest)), state };
}

/**
 * Builds the URL the system browser opens to sign in.
 * @param input The loopback port the shell listens on and the PKCE values.
 * @param input.port The loopback port.
 * @param input.challenge The PKCE challenge.
 * @param input.state The state value the callback must echo.
 * @returns The sign-in URL.
 */
export function buildSignInUrl(input: {
  port: number;
  challenge: string;
  state: string;
}): string {
  const url = new URL(DESKTOP_SIGN_IN_PATH, readConfig().serverOrigin);

  url.searchParams.set("state", input.state);
  url.searchParams.set("challenge", input.challenge);
  url.searchParams.set("port", String(input.port));

  return url.toString();
}

/**
 * @param options The query options.
 * @param options.refetchInterval How often to ask again while waiting, in milliseconds, or false to stop.
 * @returns Who is signed in on the server (`/v1/me`), or the reason they are not.
 */
export function useMe(options: { refetchInterval?: number | false } = {}) {
  return useQuery({
    queryKey: ["me"],
    retry: false,
    retryOnMount: false,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    refetchInterval: options.refetchInterval ?? false,
    // The system browser takes focus while the user signs in, so keep polling while this window is hidden.
    refetchIntervalInBackground: true,
    queryFn: async () =>
      serverClient().request("GET", "/v1/me", MeResponseSchema),
  });
}

/**
 * Whether a `/v1/me` failure means the account is not invited yet (the waitlist, `docs/SPEC.md` §7.0).
 * @param error The error from the `/v1/me` query, or null.
 * @returns True for a 403 from the server.
 */
export function isWaitlisted(error: Error | null): boolean {
  return error instanceof EngineApiError && error.status === 403;
}

/**
 * Whether a `/v1/me` failure simply means nobody has signed in on this computer yet.
 * @param error The error from the `/v1/me` query, or null.
 * @returns True for a 401 from the server.
 */
export function isSignedOut(error: Error | null): boolean {
  return error instanceof EngineApiError && error.status === 401;
}
