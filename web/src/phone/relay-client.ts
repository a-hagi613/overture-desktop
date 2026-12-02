/**
 * The phone's end of the relay (`docs/SPEC.md` §13): pairing from the QR and read-only requests to the desktop.
 *
 * The phone holds the derived relay key, never the pairing secret. It persists its own request counter before each
 * send, so a reload can never reuse a counter. A desktop answer is accepted only when it opens with the key, carries
 * a counter above the last one seen, and answers the request it was matched to. Everything else, and no answer at
 * all, reads as offline.
 */

import { authKeyOf, parsePairingQr } from "@overture/shared/pairing";
import {
  deriveRelayKey,
  generatePhoneKeyPair,
  openRelayEnvelope,
  pairingCode,
  parseRelayEnvelope,
  sealRelayEnvelope,
} from "@overture/shared/phone-crypto";
import type { RelayPayload } from "@overture/shared/phone-crypto";
import type { RelayEnvelope } from "@overture/shared/relay";
import { z } from "zod";

/** What the phone keeps for one pairing. */
export interface PhonePairing {
  relayId: string;
  key: CryptoKey;
  phoneCounter: number;
  desktopCounter: number;
  /**
   * False until the user confirms the 6-digit match on the phone (`docs/SPEC.md` §13). A pairing that is not
   * confirmed is never read from. Absent on a pairing written before the field existed, which counts as confirmed.
   */
  confirmed?: boolean | undefined;
  /** The 6-digit match both screens show. Derived from public keys only, so it is safe to keep. */
  matchCode?: string | undefined;
}

/** Where the pairing lives on the phone (IndexedDB in the app, memory in tests). */
export interface PhoneStore {
  /** The working pairing: the one reads go to. Only a confirmed match ever lands here. */
  read: () => Promise<PhonePairing | null>;
  write: (pairing: PhonePairing) => Promise<void>;
  /** A new pairing awaiting the 6-digit match. It never replaces the working pairing on its own. */
  readPending: () => Promise<PhonePairing | null>;
  writePending: (pairing: PhonePairing) => Promise<void>;
  clearPending: () => Promise<void>;
}

/** One socket to the server's relay, opened for a pairing. */
export interface PhoneSocket {
  send: (text: string) => void;
  close: () => void;
  onMessage: (handler: (text: string) => void) => void;
}

/** Opens the relay socket for a pairing. */
export interface PhoneTransport {
  open: (relayId: string) => PhoneSocket;
}

/** The outcome of one read. */
export type RequestOutcome =
  | { kind: "answer"; status: number; body: string }
  | { kind: "offline" }
  | { kind: "unpaired" };

const JsonTextSchema = z.json();

/** The result of pairing: the outcome, and the 6-digit match both screens show when it succeeded. */
export type PairingResult =
  { outcome: "paired"; code: string } | { outcome: "refused" };

/**
 * Pairs the phone with the desktop from the QR text and keeps the pairing unconfirmed until the user confirms the
 * match. The pairing secret is used only to derive the key and to make the auth key; it is not sent.
 * @param qrText The text the QR code carries.
 * @param store Where the pairing is kept.
 * @param fetchImpl The HTTP client for the server.
 * @returns `paired` with the 6-digit match, or `refused` when the QR or the server refuses.
 */
export async function pairFromQrWithCode(
  qrText: string,
  store: PhoneStore,
  fetchImpl: (
    url: string,
    init: { method: string; headers: Record<string, string>; body: string },
  ) => Promise<Response>,
): Promise<PairingResult> {
  const parsed = parsePairingQr(qrText);

  if (!parsed.ok) {
    return { outcome: "refused" };
  }

  const { relayId, desktopPublicKey, pairingSecret } = parsed.payload;
  const phone = await generatePhoneKeyPair();

  const key = await deriveRelayKey(
    phone.privateKey,
    desktopPublicKey,
    relayId,
    pairingSecret,
  );

  const response = await fetchImpl("/v1/pair/finish", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      relayId,
      phonePublicKey: phone.publicKey,
      authKey: await authKeyOf(pairingSecret),
    }),
  });

  if (!response.ok) {
    return { outcome: "refused" };
  }

  const code = await pairingCode(phone.publicKey, desktopPublicKey);

  // The new pairing waits in its own slot: the working pairing and its reads are untouched until the match is confirmed.
  await store.writePending({
    relayId,
    key,
    phoneCounter: 0,
    desktopCounter: 0,
    confirmed: false,
    matchCode: code,
  });

  return { outcome: "paired", code };
}

/**
 * Pairs the phone and reports only the outcome; see `pairFromQrWithCode` for the match.
 * @param qrText The text the QR code carries.
 * @param store Where the pairing is kept.
 * @param fetchImpl The HTTP client for the server.
 * @returns `paired`, or `refused`.
 */
export async function pairFromQr(
  qrText: string,
  store: PhoneStore,
  fetchImpl: (
    url: string,
    init: { method: string; headers: Record<string, string>; body: string },
  ) => Promise<Response>,
): Promise<"paired" | "refused"> {
  const result = await pairFromQrWithCode(qrText, store, fetchImpl);

  return result.outcome;
}

/**
 * The user confirmed the 6-digit match on the phone: the pending pairing becomes the working one.
 * @param store Where the pairings are kept.
 * @returns True when a pending pairing was confirmed, false when there was none.
 */
export async function confirmPairing(store: PhoneStore): Promise<boolean> {
  const pending = await store.readPending();

  if (pending === null) {
    return false;
  }

  await store.write({ ...pending, confirmed: true });
  await store.clearPending();

  return true;
}

/**
 * The user said the codes differ, or changed their mind: forget the pending pairing. The working pairing stays.
 * @param store Where the pairings are kept.
 */
export async function cancelPendingPairing(store: PhoneStore): Promise<void> {
  await store.clearPending();
}

/**
 * Reads one allowed route from the desktop through the relay.
 * @param path The route, from the phone allow-list.
 * @param deps The store, the transport and how long to wait for the desktop.
 * @returns The answer, offline, or unpaired.
 */
let turn: Promise<unknown> = Promise.resolve();

/**
 * Reads one allowed route from the desktop through the relay. Reads run one at a time: each one reads and writes the
 * stored counters, so two overlapping reads could otherwise move the stored counter backwards and make every later
 * request look like a replay.
 * @param path The route, from the phone allow-list.
 * @param deps The store, the transport and how long to wait for the desktop.
 * @returns The answer, offline, or unpaired.
 */
export async function requestFromDesktop(
  path: string,
  deps: { store: PhoneStore; transport: PhoneTransport; timeoutMs: number },
): Promise<RequestOutcome> {
  const previous = turn;
  const gate = Promise.withResolvers<unknown>();

  turn = gate.promise;

  try {
    await previous;

    return await readOnce(path, deps);
  } finally {
    gate.resolve(undefined);
  }
}

/**
 * One read, with the counters read and written inside it.
 * @param path The route.
 * @param deps The store, the transport and the timeout.
 * @returns The answer, offline, or unpaired.
 */
async function readOnce(
  path: string,
  deps: { store: PhoneStore; transport: PhoneTransport; timeoutMs: number },
): Promise<RequestOutcome> {
  const pairing = await deps.store.read();

  if (pairing === null || pairing.confirmed === false) {
    return { kind: "unpaired" };
  }

  const counter = pairing.phoneCounter + 1;
  const id = crypto.randomUUID();

  // The counter is persisted before the frame leaves, so a reload cannot send the same counter twice.
  await deps.store.write({ ...pairing, phoneCounter: counter });

  const envelope = await sealRelayEnvelope(
    pairing.key,
    { sender: "phone", relayId: pairing.relayId, id, kind: "request", counter },
    { method: "GET", path },
  );

  return await awaitAnswer({
    id,
    pairing,
    counter,
    envelope,
    store: deps.store,
    transport: deps.transport,
    timeoutMs: deps.timeoutMs,
  });
}

/**
 * Sends one sealed request and waits for the desktop's matching, verified answer, or for the timeout.
 * @param input The request, its pairing, and the store and transport.
 * @returns The answer, or offline.
 */
async function awaitAnswer(input: {
  id: string;
  pairing: PhonePairing;
  counter: number;
  envelope: RelayEnvelope;
  store: PhoneStore;
  transport: PhoneTransport;
  timeoutMs: number;
}): Promise<RequestOutcome> {
  const socket = input.transport.open(input.pairing.relayId);

  return await new Promise<RequestOutcome>((resolve) => {
    const timer = setTimeout(() => {
      socket.close();
      resolve({ kind: "offline" });
    }, input.timeoutMs);

    /**
     * Accepts a frame and settles the request if it is the verified answer.
     * @param text The frame text as received.
     */
    async function deliver(text: string): Promise<void> {
      const outcome = await acceptAnswer(text, input);

      if (outcome !== null) {
        clearTimeout(timer);
        socket.close();
        resolve(outcome);
      }
    }

    socket.onMessage((text) => {
      void deliver(text);
    });

    socket.send(JSON.stringify(input.envelope));
  });
}

/**
 * Accepts one desktop frame if it is the answer to this request and it verifies; otherwise returns null.
 * @param text The frame text as received.
 * @param input The request and its pairing.
 * @returns The answer, or null to keep waiting.
 */
async function acceptAnswer(
  text: string,
  input: { id: string; pairing: PhonePairing; store: PhoneStore },
): Promise<RequestOutcome | null> {
  let parsed: unknown;

  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }

  const json = JsonTextSchema.safeParse(parsed);

  if (!json.success) {
    return null;
  }

  const framed = parseRelayEnvelope(json.data);

  if (!framed.ok || framed.envelope.id !== input.id) {
    return null;
  }

  const opened = await openRelayEnvelope(
    input.pairing.key,
    framed.envelope,
    input.pairing.desktopCounter,
    "desktop",
  );

  if (!opened.ok || !isResponse(opened.plaintext)) {
    return null;
  }

  // Merge only the desktop's counter into the current pairing. The snapshot taken when the read began predates the
  // phone's own counter write, so writing it back would move the phone's counter backwards.
  const latest = await input.store.read();

  if (latest !== null) {
    await input.store.write({ ...latest, desktopCounter: opened.counter });
  }

  return {
    kind: "answer",
    status: opened.plaintext.status,
    body: opened.plaintext.body,
  };
}

/**
 * Whether a verified payload is a response rather than a request.
 * @param payload The opened payload.
 * @returns True for a response.
 */
function isResponse(
  payload: RelayPayload,
): payload is { status: number; body: string } {
  return "status" in payload;
}
