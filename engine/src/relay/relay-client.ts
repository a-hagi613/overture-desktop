/**
 * The engine's end of the phone relay (`docs/SPEC.md` §13, §15).
 *
 * The desktop holds one outbound WebSocket to the server's `/v1/relay`. Each phone frame is opened with the pairing's
 * key, checked against the replay counter and the phone allow-list, answered by the local read-only handler, and the
 * answer is sealed back. Anything else is dropped without a reply. The device token is read from a token source at
 * every connect and is never stored here, so a revoked or missing token simply leaves the relay disconnected.
 */

import { isPhoneRequestAllowed } from "@overture/shared/api";
import {
  parseRelayEnvelope,
  openRelayEnvelope,
  sealRelayEnvelope,
} from "@overture/shared/phone-crypto";
import type { RelayPayload } from "@overture/shared/phone-crypto";
import type { RelayEnvelope } from "@overture/shared/relay";
import { z } from "zod";

import { redactPhoneAnswer } from "./phone-view.ts";

/** Where the device token comes from. The engine's token store satisfies this; the relay never caches its value. */
export interface DeviceTokenSource {
  get: () => string | null;
}

/** The pairing the relay answers for: its relay id and the key both sides derived. */
export interface RelayPairing {
  relayId: string;
  key: CryptoKey;
}

/** The local answer to one allowed request. */
export interface LocalAnswer {
  status: number;
  body: string;
}

/** The outcome of handling one phone frame. */
export type FrameOutcome =
  | { kind: "reply"; text: string; phoneCounter: number }
  | {
      kind: "ignored";
      reason:
        | "malformed"
        | "version"
        | "replay"
        | "authentication"
        | "payload"
        | "fault";
    };

/** One open socket to the server. */
export interface RelaySocket {
  send: (text: string) => void;
  close: () => void;
  onMessage: (handler: (text: string) => void) => void;
  onClose: (handler: () => void) => void;
}

/** What a single frame needs. */
export interface FrameContext {
  key: CryptoKey;
  relayId: string;
  lastPhoneCounter: number;
  nextDesktopCounter: number;
  answer: (method: "GET", path: string) => Promise<LocalAnswer>;
}

const JsonTextSchema = z.json();

/**
 * Parses frame text into an envelope, or says why it is not one.
 * @param text The frame text as received.
 * @returns The envelope, or the refusal reason.
 */
function envelopeFromText(
  text: string,
):
  | { ok: true; envelope: RelayEnvelope }
  | { ok: false; reason: "malformed" | "version" } {
  let parsed: unknown;

  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, reason: "malformed" };
  }

  const json = JsonTextSchema.safeParse(parsed);

  if (!json.success) {
    return { ok: false, reason: "malformed" };
  }

  const envelope = parseRelayEnvelope(json.data);

  if (envelope.ok) {
    return { ok: true, envelope: envelope.envelope };
  }

  return {
    ok: false,
    reason: envelope.reason === "version" ? "version" : "malformed",
  };
}

/**
 * Answers one phone frame. A frame that fails to open, is replayed, or is not an allowed request gets no answer from
 * the handler; an allowed request is answered and the answer is sealed back to the phone.
 * @param text The frame text as received.
 * @param context The pairing key, the counters, and the local handler.
 * @returns The reply to send, or why the frame was ignored.
 */
export async function answerFrame(
  text: string,
  context: FrameContext,
): Promise<FrameOutcome> {
  const framed = envelopeFromText(text);

  if (!framed.ok) {
    return { kind: "ignored", reason: framed.reason };
  }

  const opened = await openRelayEnvelope(
    context.key,
    framed.envelope,
    context.lastPhoneCounter,
    "phone",
  );

  if (!opened.ok) {
    return { kind: "ignored", reason: opened.reason };
  }

  const payload: RelayPayload = opened.plaintext;

  if (!("path" in payload)) {
    return { kind: "ignored", reason: "payload" };
  }

  const answer = isPhoneRequestAllowed(payload.method, payload.path)
    ? await answerSafely(payload.path, context)
    : { status: 403, body: '{"error":"not_allowed"}' };

  const sealed = await sealRelayEnvelope(
    context.key,
    {
      sender: "desktop",
      relayId: context.relayId,
      id: framed.envelope.id,
      kind: "response",
      counter: context.nextDesktopCounter,
    },
    { status: answer.status, body: answer.body },
  );

  return {
    kind: "reply",
    text: JSON.stringify(sealed),
    phoneCounter: opened.counter,
  };
}

/**
 * Runs the local handler, turning a fault into a generic 500 so no internal detail reaches the phone.
 * @param path The allowed path.
 * @param context The local handler.
 * @returns The answer.
 */
async function answerSafely(
  path: string,
  context: FrameContext,
): Promise<LocalAnswer> {
  try {
    return redactPhoneAnswer(path, await context.answer("GET", path));
  } catch {
    return { status: 500, body: '{"error":"internal"}' };
  }
}

/**
 * Turns the server's HTTP origin into the WebSocket origin for the relay.
 * @param serverOrigin An `https://` or `http://` origin.
 * @returns The `wss://` or `ws://` origin.
 */
function webSocketOrigin(serverOrigin: string): string {
  return serverOrigin.replace(/^https:/u, "wss:").replace(/^http:/u, "ws:");
}

/** The deployment the relay connects to, and the local pieces it needs. */
export interface RelayClientDependencies {
  serverOrigin: string;
  tokens: DeviceTokenSource;
  pairing: () => RelayPairing | null;
  answer: (method: "GET", path: string) => Promise<LocalAnswer>;
  connect: (url: string, headers: Record<string, string>) => RelaySocket;
  wait?: (ms: number) => Promise<void>;
}

/** What one attempt to open the socket reports. A connected socket carries a promise that settles when it closes. */
export interface OpenOutcome {
  result: ConnectResult;
  closed?: Promise<void>;
}

/**
 * How long to wait before the next attempt: one second for the first retry, doubling, capped at one minute.
 * @param attempt The retry number, starting at 1.
 * @returns The wait in milliseconds.
 */
export function backoffFor(attempt: number): number {
  return Math.min(60_000, 1000 * 2 ** (attempt - 1));
}

/**
 * Waits for a number of milliseconds.
 * @param ms How long to wait.
 * @returns A promise that resolves when the time has passed.
 */
async function sleep(ms: number): Promise<void> {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}

/** What a connect attempt reports. */
export type ConnectResult = "connected" | "signed_out" | "unpaired" | "stopped";

/**
 * Runs one task after the previous one has settled. A task that throws does not stop the queue behind it.
 * @param previous The queue's current tail.
 * @param task The frame to answer.
 * @returns The new tail.
 */
async function afterPrevious(
  previous: Promise<void>,
  task: () => Promise<void>,
): Promise<void> {
  await previous;

  try {
    await task();
  } catch {
    // A faulted frame is dropped; the next frame is still answered in order.
  }
}

/** The relay client: `connect` opens one socket; `start` keeps one open, retrying with backoff, until `stop`. */
export interface RelayClient {
  connect: () => ConnectResult;
  start: () => Promise<void>;
  stop: () => void;
}

/**
 * Builds the relay client. `connect` reads the device token and the pairing afresh each time, so a revoked token or
 * a removed pairing takes effect on the next attempt.
 * @param dependencies The server origin, token source, pairing reader, local handler and socket factory.
 * @returns The client's `connect`.
 */
export function createRelayClient(
  dependencies: RelayClientDependencies,
): RelayClient {
  let lastPhoneCounter = 0;
  let nextDesktopCounter = 1;

  const wait = dependencies.wait ?? sleep;
  const supervision = { running: false, stopped: false };
  let activeSocket: RelaySocket | null = null;
  let servedSinceOpen = false;

  /**
   * Opens one socket if a token and a pairing exist. Reads both afresh every time.
   * @returns The outcome, and for a connected socket, a promise that settles when it closes.
   */
  function openOnce(): OpenOutcome {
    const token = dependencies.tokens.get();

    if (token === null) {
      return { result: "signed_out" };
    }

    const pairing = dependencies.pairing();

    if (pairing === null) {
      return { result: "unpaired" };
    }

    const activeKey = pairing.key;
    const activeRelayId = pairing.relayId;

    const query = new URLSearchParams({
      role: "desktop",
      relayId: activeRelayId,
    });

    const socket = dependencies.connect(
      `${webSocketOrigin(dependencies.serverOrigin)}/v1/relay?${query.toString()}`,
      { authorization: `Bearer ${token}` },
    );

    servedSinceOpen = false;
    activeSocket = socket;

    /**
     * Answers one frame and sends the reply, if there is one.
     * @param text The frame text as received.
     */
    async function deliver(text: string): Promise<void> {
      // A socket opened while signed in must not answer after sign-out or unpairing: the token and the pairing are
      // read again for every frame, and a socket that no longer has both is closed instead of answered.
      const current = dependencies.pairing();

      if (
        dependencies.tokens.get() === null ||
        current === null ||
        current.key !== activeKey
      ) {
        socket.close();

        return;
      }

      const outcome = await answerFrame(text, {
        key: activeKey,
        relayId: activeRelayId,
        lastPhoneCounter,
        nextDesktopCounter,
        answer: dependencies.answer,
      });

      if (outcome.kind === "reply") {
        lastPhoneCounter = outcome.phoneCounter;
        nextDesktopCounter += 1;
        servedSinceOpen = true;
        socket.send(outcome.text);
      }
    }

    // Frames are answered strictly in arrival order. The replay check reads the counter when a frame starts, so two
    // frames answered at once could both pass it; queuing them keeps the counter moving forward only.
    let queue: Promise<void> = Promise.resolve();

    socket.onMessage((text) => {
      queue = afterPrevious(queue, async () => deliver(text));
    });

    const closed = new Promise<void>((resolve) => {
      socket.onClose(() => {
        resolve();
      });
    });

    return { result: "connected", closed };
  }

  /**
   * Whether supervision is still wanted. A function, so the flag is re-read after each await.
   * @returns True until `stop` is called.
   */
  function isRunning(): boolean {
    return supervision.running;
  }

  /**
   * Keeps one socket open. Each closed socket waits before the next attempt; the wait grows with each failed attempt
   * and resets only after a connection has served a request. The next attempt reads the token and pairing again.
   * @param failures How many attempts in a row have failed so far.
   * @returns A promise that settles when supervision stops.
   */
  async function supervise(failures: number): Promise<void> {
    if (!isRunning()) {
      return;
    }

    const opened = openOnce();
    let nextFailures = failures + 1;

    if (opened.closed !== undefined) {
      await opened.closed;

      if (servedSinceOpen) {
        nextFailures = 1;
      }
    }

    if (!isRunning()) {
      return;
    }

    await wait(backoffFor(nextFailures));

    return supervise(nextFailures);
  }

  const client: RelayClient = {
    connect(): ConnectResult {
      if (supervision.stopped) {
        return "stopped";
      }

      return openOnce().result;
    },
    async start(): Promise<void> {
      supervision.running = true;
      supervision.stopped = false;

      return supervise(0);
    },
    stop(): void {
      supervision.running = false;
      supervision.stopped = true;
      activeSocket?.close();
      activeSocket = null;
    },
  };

  return client;
}
