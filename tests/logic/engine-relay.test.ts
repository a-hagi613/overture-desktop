import { describe, expect, test } from "bun:test";

import {
  answerFrame,
  backoffFor,
  createRelayClient,
} from "@overture/engine/relay/relay-client";
import type {
  LocalAnswer,
  RelaySocket,
} from "@overture/engine/relay/relay-client";
import {
  deriveRelayKey,
  generatePhoneKeyPair,
  openRelayEnvelope,
  sealRelayEnvelope,
} from "@overture/shared/phone-crypto";
import { PhoneApplicationDetailSchema } from "@overture/shared/api";
import { generatePairingSecret } from "@overture/shared/pairing";
import { RelayEnvelopeSchema } from "@overture/shared/relay";

const RELAY_ID = "relay_engine_0001";

/**
 * Builds a desktop-side pairing and the phone's key that opens the desktop's answers.
 * @returns The desktop key for the engine, the phone key for the test, and the phone's sealing function.
 */
async function pairing() {
  const desktop = await generatePhoneKeyPair();
  const phone = await generatePhoneKeyPair();
  const secret = generatePairingSecret();

  const desktopKey = await deriveRelayKey(
    desktop.privateKey,
    phone.publicKey,
    RELAY_ID,
    secret,
  );

  const phoneKey = await deriveRelayKey(
    phone.privateKey,
    desktop.publicKey,
    RELAY_ID,
    secret,
  );

  return { desktopKey, phoneKey };
}

/**
 * A phone request sealed as the phone would send it.
 * @param phoneKey The phone's relay key.
 * @param id The frame id.
 * @param counter The phone's counter.
 * @param request The request payload.
 * @returns The envelope's JSON text.
 */
async function phoneFrame(
  phoneKey: CryptoKey,
  id: string,
  counter: number,
  request: { method: "GET"; path: string },
): Promise<string> {
  const envelope = await sealRelayEnvelope(
    phoneKey,
    { sender: "phone", relayId: RELAY_ID, id, kind: "request", counter },
    request,
  );

  return JSON.stringify(envelope);
}

/**
 * Sends one phone frame and opens the sealed answer.
 * @param phoneKey The phone's relay key.
 * @param desktopKey The desktop's relay key.
 * @param handler What the local engine would answer.
 * @param path The allowed read the phone asks for.
 * @returns The opened response, or the frame outcome when it was not answered.
 */
async function askPhone(
  phoneKey: CryptoKey,
  desktopKey: CryptoKey,
  handler: () => Promise<LocalAnswer>,
  path = "/api/v1/applications/app_1",
) {
  const text = await phoneFrame(phoneKey, "req_detail", 1, {
    method: "GET",
    path,
  });

  const reply = await answerFrame(text, {
    key: desktopKey,
    relayId: RELAY_ID,
    lastPhoneCounter: 0,
    nextDesktopCounter: 1,
    answer: handler,
  });

  if (reply.kind !== "reply") {
    throw new Error(`the phone got no reply: ${reply.reason}`);
  }

  const opened = await openRelayEnvelope(
    phoneKey,
    RelayEnvelopeSchema.parse(JSON.parse(reply.text)),
    0,
    "desktop",
  );

  if (!opened.ok) {
    throw new Error(`the reply did not open: ${opened.reason}`);
  }

  if (!("body" in opened.plaintext)) {
    throw new Error("the reply did not open as a response");
  }

  return opened.plaintext;
}

describe("§13 engine answers only the phone allow-list", () => {
  test("an allowed GET is answered with a response sealed to the phone", async () => {
    const { desktopKey, phoneKey } = await pairing();

    const text = await phoneFrame(phoneKey, "req_1", 1, {
      method: "GET",
      path: "/api/v1/today",
    });

    const reply = await answerFrame(text, {
      key: desktopKey,
      relayId: RELAY_ID,
      lastPhoneCounter: 0,
      nextDesktopCounter: 1,
      answer: async () => answered({ status: 200, body: '{"ready":3}' }),
    });

    expect(reply.kind).toBe("reply");

    if (reply.kind !== "reply") {
      return;
    }

    const opened = await openRelayEnvelope(
      phoneKey,
      RelayEnvelopeSchema.parse(JSON.parse(reply.text)),
      0,
      "desktop",
    );

    expect(opened).toEqual({
      ok: true,
      counter: 1,
      plaintext: { status: 200, body: '{"ready":3}' },
    });
  });

  test("a route outside the allow-list is refused with 403 and never reaches the handler", async () => {
    const { desktopKey, phoneKey } = await pairing();

    const text = await phoneFrame(phoneKey, "req_2", 1, {
      method: "GET",
      path: "/api/v1/settings",
    });

    let reached = false;

    const reply = await answerFrame(text, {
      key: desktopKey,
      relayId: RELAY_ID,
      lastPhoneCounter: 0,
      nextDesktopCounter: 1,
      answer: async () => {
        reached = true;

        return answered({ status: 200, body: "{}" });
      },
    });

    expect(reached).toBe(false);
    expect(reply.kind).toBe("reply");

    if (reply.kind !== "reply") {
      return;
    }

    const opened = await openRelayEnvelope(
      phoneKey,
      RelayEnvelopeSchema.parse(JSON.parse(reply.text)),
      0,
      "desktop",
    );

    expect(opened).toMatchObject({ ok: true, plaintext: { status: 403 } });
  });

  test("a replayed phone frame is ignored and the handler is not called", async () => {
    const { desktopKey, phoneKey } = await pairing();

    const text = await phoneFrame(phoneKey, "req_3", 4, {
      method: "GET",
      path: "/api/v1/health",
    });

    const reply = await answerFrame(text, {
      key: desktopKey,
      relayId: RELAY_ID,
      lastPhoneCounter: 4,
      nextDesktopCounter: 1,
      answer: async () => answered({ status: 200, body: "{}" }),
    });

    expect(reply).toEqual({ kind: "ignored", reason: "replay" });
  });

  test("a frame that does not open with this pairing's key is ignored", async () => {
    const { desktopKey } = await pairing();
    const stranger = await pairing();

    const text = await phoneFrame(stranger.phoneKey, "req_4", 1, {
      method: "GET",
      path: "/api/v1/health",
    });

    const reply = await answerFrame(text, {
      key: desktopKey,
      relayId: RELAY_ID,
      lastPhoneCounter: 0,
      nextDesktopCounter: 1,
      answer: async () => answered({ status: 200, body: "{}" }),
    });

    expect(reply).toEqual({ kind: "ignored", reason: "authentication" });
  });
});

describe("§15 the phone never receives answer values", () => {
  const detail = {
    applyUrl: "https://greenhouse.example.test/jobs/1",
    approvedHash: "hash_that_must_not_travel",
    ats: "greenhouse",
    answers: [
      {
        fieldId: "field_email",
        flagged: false,
        label: "Email",
        required: true,
        source: "fact",
        value: "fake.person@example.test",
      },
      {
        fieldId: "field_why",
        flagged: false,
        label: "Why us",
        required: false,
        source: "writing",
        value: "Because the fake company is lovely.",
      },
      {
        fieldId: "field_address",
        flagged: false,
        label: "Address Line 1",
        required: true,
        source: "fact",
        value: "123 Sample Street",
      },
    ],
    company: "Fake Company",
    documents: [
      { body: "Dear Fake Company, I am a fake person.", kind: "cover_letter" },
    ],
    flags: [],
    id: "app_1",
    jobId: "job_1",
    needsYouReason: null,
    place: "Remote",
    score: 91,
    state: "ready",
    stateChangedAt: "2026-12-01T10:00:00.000Z",
    submittedAt: null,
    timeline: [],
    title: "Platform Engineer",
  } as const;

  test("the application detail is redacted before it is sealed to the phone", async () => {
    const { desktopKey, phoneKey } = await pairing();

    const answer = await askPhone(phoneKey, desktopKey, async () =>
      answered({ body: JSON.stringify(detail), status: 200 }),
    );

    const body = PhoneApplicationDetailSchema.parse(JSON.parse(answer.body));

    // The phone keeps the card's shape and labels, and loses every value and document body.
    expect(answer.status).toBe(200);
    expect(body.answers).toEqual([
      {
        fieldId: "field_email",
        flagged: false,
        label: "Email",
        required: true,
        source: "fact",
      },
      {
        fieldId: "field_why",
        flagged: false,
        label: "Why us",
        required: false,
        source: "writing",
      },
      {
        fieldId: "field_address",
        flagged: false,
        label: "Address Line 1",
        required: true,
        source: "fact",
      },
    ]);
    expect(body.documents).toEqual([{ kind: "cover_letter" }]);
    expect(answer.body).not.toContain("approvedHash");
    expect(answer.body).not.toContain("fake.person@example.test");
    expect(answer.body).not.toContain("Because the fake company is lovely.");
    expect(answer.body).not.toContain("Dear Fake Company, I am a fake person.");
    expect(answer.body).not.toContain("123 Sample Street");
    expect(answer.body).not.toContain("hash_that_must_not_travel");
  });

  test("a detail body the relay cannot parse is refused, never relayed raw", async () => {
    const { desktopKey, phoneKey } = await pairing();

    const answer = await askPhone(phoneKey, desktopKey, async () =>
      answered({
        body: '{"answers": [{"value": "fake.person@example.test"',
        status: 200,
      }),
    );

    expect(answer.status).toBe(500);
    expect(answer.body).not.toContain("fake.person@example.test");
  });

  test("the other allowed reads pass through unchanged", async () => {
    const { desktopKey, phoneKey } = await pairing();

    const answer = await askPhone(
      phoneKey,
      desktopKey,
      async () => answered({ body: '{"ready":3}', status: 200 }),
      "/api/v1/today",
    );

    expect(answer).toEqual({ body: '{"ready":3}', status: 200 });
  });
});

describe("§13 engine relay frames are answered one at a time", () => {
  test("overlapping frames cannot both pass the replay check: a replay of an earlier counter gets no reply", async () => {
    const { desktopKey, phoneKey } = await pairing();
    const sent: string[] = [];
    const captured = new Map<string, (text: string) => void>();

    const client = createRelayClient({
      serverOrigin: "https://overture-next.example.test",
      tokens: { get: () => "tok_one" },
      pairing: () => ({ relayId: RELAY_ID, key: desktopKey }),
      answer: async () => answered({ status: 200, body: "{}" }),
      connect: () => ({
        ...fakeSocket(),
        send: (text: string) => {
          sent.push(text);
        },
        onMessage: (handler: (text: string) => void) => {
          captured.set("message", handler);
        },
      }),
    });

    expect(client.connect()).toBe("connected");

    const deliver = captured.get("message");

    if (deliver === undefined) {
      throw new Error("the client did not register a message handler");
    }

    const five = await phoneFrame(phoneKey, "req_5", 5, {
      method: "GET",
      path: "/api/v1/health",
    });

    const six = await phoneFrame(phoneKey, "req_6", 6, {
      method: "GET",
      path: "/api/v1/health",
    });

    const replayOfFive = await phoneFrame(phoneKey, "req_5b", 5, {
      method: "GET",
      path: "/api/v1/health",
    });

    deliver(five);
    deliver(six);
    deliver(replayOfFive);
    await new Promise((resolve) => {
      setTimeout(resolve, 20);
    });

    expect(sent.length).toBe(2);
  });
});

describe("§13 engine relay connection", () => {
  test("with no device token the relay stays disconnected and never connects", () => {
    let connects = 0;

    const client = createRelayClient({
      serverOrigin: "https://overture-next.example.test",
      tokens: { get: () => null },
      pairing: () => null,
      answer: async () => answered({ status: 200, body: "{}" }),
      connect: () => {
        connects += 1;

        return fakeSocket();
      },
    });

    expect(client.connect()).toBe("signed_out");
    expect(connects).toBe(0);
  });

  test("the device token is read at each connect, never cached, and sent as a bearer", async () => {
    const { desktopKey } = await pairing();
    let token: string | null = "tok_one";
    const seen: string[] = [];

    const client = createRelayClient({
      serverOrigin: "https://overture-next.example.test",
      tokens: { get: () => token },
      pairing: () => ({ relayId: RELAY_ID, key: desktopKey }),
      answer: async () => answered({ status: 200, body: "{}" }),
      connect: (url, headers) => {
        seen.push(`${url} ${headers.authorization ?? ""}`);

        return fakeSocket();
      },
    });

    expect(client.connect()).toBe("connected");

    token = null;

    expect(client.connect()).toBe("signed_out");
    expect(seen).toEqual([
      "wss://overture-next.example.test/v1/relay?role=desktop&relayId=relay_engine_0001 Bearer tok_one",
    ]);
  });
});

/**
 * A local handler that answers with the given value.
 * @param value The answer.
 * @returns The handler's answer, as a promise.
 */
async function answered(value: LocalAnswer): Promise<LocalAnswer> {
  return new Promise<LocalAnswer>((resolve) => {
    resolve(value);
  });
}

/**
 * A socket that records what is sent and does nothing else.
 * @returns A fake socket.
 */
function fakeSocket(): RelaySocket {
  return {
    send: () => undefined,
    close: () => undefined,
    onMessage: () => undefined,
    onClose: () => undefined,
  };
}

describe("§13 engine relay reconnects with backoff", () => {
  test("a dropped socket is retried with doubling delays, capped, and the supervisor stops on request", async () => {
    const { desktopKey } = await pairing();
    const waits: number[] = [];
    let connects = 0;
    let stopper: (() => void) | null = null;

    const client = createRelayClient({
      serverOrigin: "https://overture-next.example.test",
      tokens: { get: () => "tok_one" },
      pairing: () => ({ relayId: RELAY_ID, key: desktopKey }),
      answer: async () => answered({ status: 200, body: "{}" }),
      connect: () => {
        connects += 1;

        return { ...fakeSocket(), onClose: (handler: () => void) => handler() };
      },
      wait: async (ms: number) => {
        waits.push(ms);

        if (waits.length === 5) {
          stopper?.();
        }

        return new Promise<void>((resolve) => {
          resolve();
        });
      },
    });

    stopper = () => {
      client.stop();
    };

    await client.start();

    expect(waits).toEqual([1000, 2000, 4000, 8000, 16_000]);
    expect(connects).toBe(5);
  });

  test("the token is read again on every attempt, so a removed token stops new connections", async () => {
    const { desktopKey } = await pairing();
    const waits: number[] = [];
    let token: string | null = "tok_one";
    let connects = 0;

    const client = createRelayClient({
      serverOrigin: "https://overture-next.example.test",
      tokens: { get: () => token },
      pairing: () => ({ relayId: RELAY_ID, key: desktopKey }),
      answer: async () => answered({ status: 200, body: "{}" }),
      connect: () => {
        connects += 1;
        token = null;

        return { ...fakeSocket(), onClose: (handler: () => void) => handler() };
      },
      wait: async (ms: number) => {
        waits.push(ms);

        if (waits.length === 3) {
          client.stop();
        }

        return new Promise<void>((resolve) => {
          resolve();
        });
      },
    });

    await client.start();

    expect(connects).toBe(1);
    expect(waits.length).toBe(3);
  });
});

describe("§13 engine relay stops cleanly", () => {
  test("stop() closes the socket that is open, so a stopped relay serves no more phone requests", async () => {
    const { desktopKey } = await pairing();
    const closeHandlers: (() => void)[] = [];
    let closed = 0;

    const client = createRelayClient({
      serverOrigin: "https://overture-next.example.test",
      tokens: { get: () => "tok_one" },
      pairing: () => ({ relayId: RELAY_ID, key: desktopKey }),
      answer: async () => answered({ status: 200, body: "{}" }),
      connect: () => ({
        ...fakeSocket(),
        onClose: (handler: () => void) => {
          closeHandlers.push(handler);
        },
        close: () => {
          closed += 1;

          for (const handler of closeHandlers) {
            handler();
          }
        },
      }),
      wait: async () =>
        new Promise<void>((resolve) => {
          resolve();
        }),
    });

    const supervising = client.start();
    client.stop();
    await supervising;

    expect(closed).toBe(1);
  });

  test("the retry delay is capped at one minute however many attempts have failed", () => {
    expect(backoffFor(7)).toBe(60_000);
    expect(backoffFor(40)).toBe(60_000);
  });
});

describe("§13 engine relay is a no-op once stopped", () => {
  test("connect() after stop() opens no socket and reports stopped", async () => {
    const { desktopKey } = await pairing();
    let connects = 0;

    const client = createRelayClient({
      serverOrigin: "https://overture-next.example.test",
      tokens: { get: () => "tok_one" },
      pairing: () => ({ relayId: RELAY_ID, key: desktopKey }),
      answer: async () => answered({ status: 200, body: "{}" }),
      connect: () => {
        connects += 1;

        return fakeSocket();
      },
    });

    client.stop();

    expect(client.connect()).toBe("stopped");
    expect(connects).toBe(0);
  });
});

/**
 * Waits until the value is set, up to a deadline.
 * @param ready Returns the value once it is set, or null while it is not.
 * @returns The value.
 */
async function settled<T>(ready: () => T | null): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const started = Date.now();

    const timer = setInterval(() => {
      const value = ready();

      if (value !== null) {
        clearInterval(timer);
        resolve(value);
      } else if (Date.now() - started > 3000) {
        clearInterval(timer);
        reject(new Error("the socket never received its handler"));
      }
    }, 5);
  });
}

/** What the sign-out test's fake socket and token look like while the engine runs. */
interface LiveSocket {
  token: string | null;
  deliver: ((text: string) => void) | null;
  closedByEngine: boolean;
}

describe("§13 a signed-out desktop answers no frame on a socket it already opened", () => {
  test("after sign-out, a phone frame on the open socket gets no answer and the socket is closed", async () => {
    const { desktopKey, phoneKey } = await pairing();

    const live: LiveSocket = {
      token: "tok_one",
      deliver: null,
      closedByEngine: false,
    };

    const sent: string[] = [];
    const replies: number[] = [];

    const client = createRelayClient({
      serverOrigin: "https://overture-next.example.test",
      tokens: { get: () => live.token },
      pairing: () => ({ relayId: RELAY_ID, key: desktopKey }),
      answer: async () => {
        replies.push(1);

        return answered({ status: 200, body: "{}" });
      },
      connect: () => ({
        send: (text: string) => {
          sent.push(text);
        },
        close: () => {
          live.closedByEngine = true;
        },
        onMessage: (handler: (text: string) => void) => {
          live.deliver = handler;
        },
        onClose: () => undefined,
      }),
      wait: async () =>
        new Promise<void>((resolve) => {
          resolve();
        }),
    });

    void client.start();

    const deliver = await settled(() => live.deliver);

    live.token = null;

    const frame = await phoneFrame(phoneKey, "req_after_sign_out", 1, {
      method: "GET",
      path: "/api/v1/today",
    });

    deliver(frame);

    await new Promise<void>((resolve) => {
      setTimeout(resolve, 100);
    });

    client.stop();

    expect(replies).toEqual([]);
    expect(sent).toEqual([]);
    expect(live.closedByEngine).toBe(true);
  });
});
