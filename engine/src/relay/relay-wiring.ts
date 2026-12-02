/**
 * The real pieces the engine gives the relay client (`docs/SPEC.md` §13, §15): the WebSocket to the server, the local
 * answer that calls the engine's own HTTP server, and the holder for the current pairing. The relay client itself
 * never sees the device token except through its token source, and nothing here logs a token or a payload.
 */

import type { LocalAnswer, RelayPairing } from "./relay-client.ts";

/** The engine's own HTTP call, injectable for tests. */
export type LocalFetch = (
  url: string,
  init: { method: string; headers: Record<string, string> },
) => Promise<Response>;

/**
 * Answers an allowed relay request by calling the engine's own loopback server with the shell's API token. The relay
 * only passes allow-listed paths here, so this is the same read-only surface the desktop app uses.
 * @param serverUrl The engine's loopback origin.
 * @param apiToken The shell's API token for the engine.
 * @param fetchImpl The HTTP call; the engine passes `fetch`.
 * @returns The local answer function.
 */
export function localAnswerer(
  serverUrl: string,
  apiToken: string,
  fetchImpl: LocalFetch,
) {
  return async (method: "GET", path: string): Promise<LocalAnswer> => {
    const response = await fetchImpl(new URL(path, serverUrl).toString(), {
      method,
      headers: { authorization: `Bearer ${apiToken}` },
    });

    return { status: response.status, body: await response.text() };
  };
}

/** Holds the pairing the relay uses. Empty until a pairing completes; the key stays in memory. */
export interface PairingHolder {
  current: () => RelayPairing | null;
  set: (pairing: RelayPairing | null) => void;
}

/**
 * Makes the in-memory pairing holder.
 * @returns The holder, empty to begin with.
 */
export function pairingHolder(): PairingHolder {
  let held: RelayPairing | null = null;

  return {
    current: () => held,
    set: (pairing: RelayPairing | null) => {
      held = pairing;
    },
  };
}
