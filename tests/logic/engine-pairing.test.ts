import { describe, expect, test } from "bun:test";

import {
  beginPairing,
  completePairing,
  sendCounts,
} from "@overture/engine/relay/pairing-flow";
import {
  localAnswerer,
  pairingHolder,
} from "@overture/engine/relay/relay-wiring";
import {
  generatePairingSecret,
  parsePairingQr,
} from "@overture/shared/pairing";
import {
  deriveRelayKey,
  generatePhoneKeyPair,
  openRelayEnvelope,
  sealRelayEnvelope,
} from "@overture/shared/phone-crypto";

const SERVER = "https://overture-next.example.test";
const TOKEN = "device_token_for_test";

/**
 * A fetch stand-in that records each request and answers with the given status and body.
 * @param answers The response for each request, in order.
 * @returns The fetch and the recorded requests.
 */
function recordingFetch(answers: { status: number; body: unknown }[]) {
  const requests: {
    url: string;
    method: string;
    headers: Record<string, string>;
    body: string;
  }[] = [];

  let next = 0;

  const fetchImpl = async (
    url: string,
    init: { method: string; headers: Record<string, string>; body?: string },
  ) => {
    requests.push({
      url,
      method: init.method,
      headers: init.headers,
      body: init.body ?? "",
    });
    const answer = answers[next] ?? { status: 500, body: {} };
    next += 1;

    return new Promise<Response>((resolve) => {
      resolve(Response.json(answer.body, { status: answer.status }));
    });
  };

  return { fetchImpl, requests };
}

const tokens = { get: () => TOKEN };
const signedOut = { get: () => null };

describe("§13 desktop starts pairing without sending the secret", () => {
  test("the QR carries the secret, the server sees only the verifier, and the token is sent as a bearer", async () => {
    const { fetchImpl, requests } = recordingFetch([
      { status: 200, body: { expiresAt: "2026-12-03T00:05:00.000Z" } },
    ]);

    const pending = await beginPairing({
      serverOrigin: SERVER,
      tokens,
      fetchImpl,
    });

    const [sent] = requests;
    const parsed = parsePairingQr(pending.qr);

    expect(parsed.ok).toBe(true);
    expect(sent?.url).toBe(`${SERVER}/v1/pair/start`);
    expect(sent?.headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(sent?.body).not.toContain(
      parsed.ok ? parsed.payload.pairingSecret : "no-secret",
    );
  });

  test("with no token the desktop refuses to start pairing and sends nothing", async () => {
    const { fetchImpl, requests } = recordingFetch([]);

    const pending = await beginPairing({
      serverOrigin: SERVER,
      tokens: signedOut,
      fetchImpl,
    }).catch(() => null);

    expect(pending).toBeNull();
    expect(requests.length).toBe(0);
  });
});

describe("§13 desktop completes pairing once the phone has finished", () => {
  test("a waiting pairing yields no key; a finished one yields a key that opens the phone's frames", async () => {
    const started = recordingFetch([
      { status: 200, body: { expiresAt: "2026-12-03T00:05:00.000Z" } },
    ]);

    const pending = await beginPairing({
      serverOrigin: SERVER,
      tokens,
      fetchImpl: started.fetchImpl,
    });

    const parsed = parsePairingQr(pending.qr);

    if (!parsed.ok) {
      throw new Error("the desktop produced an unreadable QR");
    }

    const waiting = recordingFetch([
      { status: 200, body: { state: "waiting", phonePublicKey: null } },
    ]);

    expect(
      await completePairing(pending, {
        serverOrigin: SERVER,
        tokens,
        fetchImpl: waiting.fetchImpl,
      }),
    ).toEqual({
      kind: "waiting",
    });

    const phone = await generatePhoneKeyPair();

    const phoneKey = await deriveRelayKey(
      phone.privateKey,
      parsed.payload.desktopPublicKey,
      parsed.payload.relayId,
      parsed.payload.pairingSecret,
    );

    const finished = recordingFetch([
      {
        status: 200,
        body: { state: "paired", phonePublicKey: phone.publicKey },
      },
    ]);

    const result = await completePairing(pending, {
      serverOrigin: SERVER,
      tokens,
      fetchImpl: finished.fetchImpl,
    });

    if (result.kind !== "paired") {
      throw new Error("the finished pairing did not complete");
    }

    const sealed = await sealRelayEnvelope(
      result.pairing.key,
      {
        sender: "desktop",
        relayId: result.pairing.relayId,
        id: "r1",
        kind: "response",
        counter: 1,
      },
      { status: 200, body: "{}" },
    );

    expect((await openRelayEnvelope(phoneKey, sealed, 0, "desktop")).ok).toBe(
      true,
    );
  });
});

describe("§13 desktop pushes counts with its token, read per use", () => {
  test("a push sends only the kind and count, as a bearer, and a signed-out desktop sends nothing", async () => {
    const pushed = recordingFetch([
      { status: 200, body: { sent: 1, gone: 0, refused: 0 } },
    ]);

    const outcome = await sendCounts(
      { serverOrigin: SERVER, tokens, fetchImpl: pushed.fetchImpl },
      "ready",
      3,
    );

    expect(outcome).toEqual({ kind: "sent", sent: 1 });
    expect(pushed.requests[0]?.body).toBe(
      JSON.stringify({ kind: "ready", count: 3 }),
    );

    const silent = recordingFetch([]);

    expect(
      await sendCounts(
        {
          serverOrigin: SERVER,
          tokens: signedOut,
          fetchImpl: silent.fetchImpl,
        },
        "ready",
        3,
      ),
    ).toEqual({
      kind: "signed_out",
    });
    expect(silent.requests.length).toBe(0);
  });
});

describe("§15 the relay answers through the engine's own server with its API token", () => {
  test("the local answer calls the loopback route with the shell's token and returns the body unchanged", async () => {
    const calls: { url: string; authorization: string }[] = [];

    const answer = localAnswerer(
      "http://127.0.0.1:4317",
      "api_token_for_test",
      async (url, init) => {
        calls.push({ url, authorization: init.headers.authorization ?? "" });

        return new Promise<Response>((resolve) => {
          resolve(new Response('{"summary":{}}', { status: 200 }));
        });
      },
    );

    const result = await answer("GET", "/api/v1/today");

    expect(calls).toEqual([
      {
        url: "http://127.0.0.1:4317/api/v1/today",
        authorization: "Bearer api_token_for_test",
      },
    ]);
    expect(result).toEqual({ status: 200, body: '{"summary":{}}' });
  });

  test("the pairing holder starts empty and keeps the pairing once set", async () => {
    const holder = pairingHolder();

    expect(holder.current()).toBeNull();

    const key = await deriveRelayKey(
      (await generatePhoneKeyPair()).privateKey,
      (await generatePhoneKeyPair()).publicKey,
      "relay_holder",
      generatePairingSecret(),
    );

    holder.set({ relayId: "relay_holder", key });

    expect(holder.current()?.relayId).toBe("relay_holder");
  });
});
