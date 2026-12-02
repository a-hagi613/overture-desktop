/**
 * The real pieces the engine gives the relay client (`docs/SPEC.md` §13, §15): the WebSocket to the server, the local
 * answer that calls the engine's own HTTP server, and the holder for the current pairing. The relay client itself
 * never sees the device token except through its token source, and nothing here logs a token or a payload.
 */

import { createRequire } from "node:module";

import { exportRelayKey, importRelayKey } from "@overture/shared/phone-crypto";
import { z } from "zod";

import type { RelayPairingStore } from "./pairing-store.ts";
import type { LocalAnswer, RelayPairing, RelaySocket } from "./relay-client.ts";

/**
 * The part of the `ws` client the relay uses. `ws` ships no types and the relay adds no type package, so this is the
 * contract the relay relies on; the constructor is checked at load time, before any socket is made.
 */
interface WsSocket {
  send: (data: string) => void;
  close: () => void;
  on: (
    event: "message",
    listener: (data: Buffer, isBinary: boolean) => void,
  ) => void;
}

interface WsSocketEvents {
  on: (event: "close" | "error", listener: () => void) => void;
}

type WsConstructor = new (
  address: string,
  options: { headers: Record<string, string> },
) => WsSocket & WsSocketEvents;

const WsConstructorSchema = z.custom<WsConstructor>(
  (value) => Object.prototype.toString.call(value) === "[object Function]",
);

// createRequire is the only way to load the untyped CommonJS client from an ES module; the zod check above and below
// it is what makes the value trustworthy before any socket is opened.
const WsClient = WsConstructorSchema.parse(
  createRequire(import.meta.url)("ws"),
);

/** The engine's own HTTP call, injectable for tests. */
export type LocalFetch = (
  url: string,
  init: { method: string; headers: Record<string, string> },
) => Promise<Response>;

/**
 * The engine's own loopback call, the one the local answer makes.
 * @param url The loopback URL.
 * @param init The method and headers.
 * @returns The response.
 */
export async function engineLoopbackFetch(
  url: string,
  init: { method: string; headers: Record<string, string> },
): Promise<Response> {
  return await fetch(url, init);
}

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

/**
 * Wraps a `ws` client as the relay's socket. Binary frames are dropped; only text envelopes are passed on. A socket
 * error counts as a close, so the supervisor reconnects instead of the process crashing on an unhandled error.
 * @param url The relay URL, with the role and relay id. It never carries the token.
 * @param headers The headers, including the device token as a bearer.
 * @returns The socket the relay client drives.
 */
export function openDesktopSocket(
  url: string,
  headers: Record<string, string>,
): RelaySocket {
  const socket = new WsClient(url, { headers });

  return {
    send: (text: string) => {
      socket.send(text);
    },
    close: () => {
      socket.close();
    },
    onMessage: (handler: (text: string) => void) => {
      socket.on("message", (data, isBinary) => {
        if (!isBinary) {
          handler(data.toString());
        }
      });
    },
    onClose: (handler: () => void) => {
      socket.on("close", () => {
        handler();
      });
      socket.on("error", () => {
        handler();
      });
    },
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

/**
 * Writes a completed pairing to the sealed store and makes it the one the relay uses. The key is exported as raw bytes
 * only for the store; it is never logged.
 * @param store The sealed pairing store.
 * @param holder The holder the relay reads.
 * @param pairing The completed pairing.
 */
export async function persistRelayPairing(
  store: RelayPairingStore,
  holder: PairingHolder,
  pairing: RelayPairing,
): Promise<void> {
  store.save({
    relayId: pairing.relayId,
    keyRaw: await exportRelayKey(pairing.key),
  });
  holder.set(pairing);
}

/**
 * Restores the stored pairing at startup. A record that no longer imports is cleared, so the relay stays unpaired
 * rather than running on a key it cannot use.
 * @param store The sealed pairing store.
 * @param holder The holder the relay reads.
 */
export async function restoreRelayPairing(
  store: RelayPairingStore,
  holder: PairingHolder,
): Promise<void> {
  const stored = store.load();

  if (stored === null) {
    return;
  }

  try {
    holder.set({
      relayId: stored.relayId,
      key: await importRelayKey(stored.keyRaw),
    });
  } catch {
    store.clear();
    holder.set(null);
  }
}
