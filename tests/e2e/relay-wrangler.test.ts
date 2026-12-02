/**
 * The phone relay against a real `wrangler dev` Worker (`docs/SPEC.md` §13, §15, §20). A desktop signs in through the
 * same local Google stand-in as `server.test.ts`, pairs with a phone signed in to the same account, and then the
 * engine's own relay client carries sealed requests to the phone. The test proves the relay connects with the bearer
 * header, answers only the phone allow-list, pushes counts, and reconnects after the Worker restarts. Every name is
 * fake, and no real account, device or phone is involved.
 */

import { describe, expect, test } from "bun:test";
import { createRequire } from "node:module";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createPairingController } from "@overture/engine/relay/pairing-controller";
import type { PairingController } from "@overture/engine/relay/pairing-controller";
import { sendCounts } from "@overture/engine/relay/pairing-flow";
import type { PairingFlowDependencies } from "@overture/engine/relay/pairing-flow";
import { createRelayClient } from "@overture/engine/relay/relay-client";
import type { LocalAnswer } from "@overture/engine/relay/relay-client";
import {
  openDesktopSocket,
  pairingHolder,
} from "@overture/engine/relay/relay-wiring";
import { authKeyOf, parsePairingQr } from "@overture/shared/pairing";
import {
  deriveRelayKey,
  generatePhoneKeyPair,
  openRelayEnvelope,
  sealRelayEnvelope,
} from "@overture/shared/phone-crypto";
import { pkceChallenge, randomToken } from "@overture/server/crypto";
import { DesktopTokenResponseSchema } from "@overture/shared/server-api";
import { RelayEnvelopeSchema } from "@overture/shared/relay";
import { toBase64Url } from "@overture/shared/base64url";
import { z } from "zod";

const root = join(import.meta.dir, "..", "..");
const wrangler = join(root, "node_modules", ".bin", "wrangler");
const ADMIN_TOKEN = "e2e-admin-token";
const BETTER_AUTH_SECRET = "e2e-only-not-a-real-auth-secret-x";
const DESKTOP_EMAIL = "relay-desktop@example.com";

interface FakeGoogle {
  url: string;
  setEmail: (email: string) => void;
  stop: () => void;
}

const processes: (() => Promise<void> | void)[] = [];
let googleStub: FakeGoogle;
let worker: ReturnType<typeof Bun.spawn> | null = null;
let base = "";
let workerPort = 0;
let persistence = "";
let logs = "";
let vapidPublic = "";
let vapidPrivate = "";

/**
 * @param server A bound Bun server.
 * @returns Its port.
 */
function listeningPort(server: { port: number | undefined }): number {
  if (server.port === undefined) {
    throw new Error("the local test server did not bind a port");
  }

  return server.port;
}

/**
 * @returns A port that was free a moment ago.
 */
function freePort(): number {
  const server = Bun.serve({ port: 0, fetch: () => new Response("ok") });
  const port = listeningPort(server);

  void server.stop(true);

  return port;
}

/**
 * The local Google stand-in: it issues a code for the chosen email and checks PKCE, like Google does.
 * @returns The stand-in.
 */
function startFakeGoogle(): FakeGoogle {
  let currentEmail = DESKTOP_EMAIL;

  const codes = new Map<
    string,
    { challenge: string; redirectUri: string; email: string }
  >();

  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      const url = new URL(request.url);

      if (url.pathname === "/o/oauth2/v2/auth") {
        const challenge = url.searchParams.get("code_challenge") ?? "";
        const redirectUri = url.searchParams.get("redirect_uri") ?? "";

        if (challenge === "" || redirectUri === "") {
          return new Response("bad authorize request", { status: 400 });
        }

        const code = crypto.randomUUID();

        codes.set(code, { challenge, redirectUri, email: currentEmail });

        const target = new URL(redirectUri);

        target.searchParams.set("code", code);
        target.searchParams.set("state", url.searchParams.get("state") ?? "");

        return Response.redirect(target.toString(), 302);
      }

      if (url.pathname === "/token") {
        const form = await request.formData();
        const code = z.string().parse(form.get("code"));
        const verifier = z.string().parse(form.get("code_verifier"));
        const pending = codes.get(code);

        if (
          pending === undefined ||
          (await pkceChallenge(verifier)) !== pending.challenge
        ) {
          return Response.json({ error: "invalid_grant" }, { status: 400 });
        }

        codes.delete(code);

        return Response.json({
          access_token: "e2e-google-access-token",
          token_type: "Bearer",
          expires_in: 3600,
        });
      }

      if (url.pathname === "/userinfo") {
        return Response.json({
          sub: "e2e-google-subject",
          email: currentEmail,
          email_verified: true,
          name: "E2E Person",
        });
      }

      return new Response("not found", { status: 404 });
    },
  });

  const port = listeningPort(server);

  const entry: FakeGoogle = {
    url: `http://127.0.0.1:${String(port)}`,
    setEmail: (email) => {
      currentEmail = email;
    },
    stop: () => {
      void server.stop(true);
    },
  };

  processes.push(entry.stop);

  return entry;
}

/**
 * Makes a throwaway VAPID key pair for this run only, in the form the Worker reads: the public key as an uncompressed
 * P-256 point and the private key as the scalar, both base64url. It is never written to the repo.
 * @returns Nothing.
 */
async function makeVapidKeys(): Promise<void> {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );

  const raw = new Uint8Array(
    await crypto.subtle.exportKey("raw", pair.publicKey),
  );

  const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);

  vapidPublic = toBase64Url(raw);
  vapidPrivate = jwk.d ?? "";
}

/**
 * Starts `wrangler dev` on a fixed port and persistence folder, so a restart keeps the same Worker state.
 * @returns Nothing.
 */
async function startWorker(): Promise<void> {
  worker = Bun.spawn({
    cmd: [
      wrangler,
      "dev",
      "--config",
      "server/wrangler.jsonc",
      "--ip",
      "127.0.0.1",
      "--port",
      String(workerPort),
      "--inspector-port",
      String(freePort()),
      "--persist-to",
      persistence,
      "--var",
      `PUBLIC_ORIGIN:${base}`,
      "--var",
      `ADMIN_TOKEN:${ADMIN_TOKEN}`,
      "--var",
      `BETTER_AUTH_SECRET:${BETTER_AUTH_SECRET}`,
      "--var",
      "GOOGLE_CLIENT_ID:e2e-client",
      "--var",
      "GOOGLE_CLIENT_SECRET:e2e-secret",
      "--var",
      `GOOGLE_AUTHORIZE_URL:${googleStub.url}/o/oauth2/v2/auth`,
      "--var",
      `GOOGLE_TOKEN_URL:${googleStub.url}/token`,
      "--var",
      `GOOGLE_USERINFO_URL:${googleStub.url}/userinfo`,
      "--var",
      "ANTHROPIC_API_KEY:not-a-real-anthropic-key",
      "--var",
      `AI_MONTHLY_BUDGET_MICROS:1000`,
      "--var",
      "STRIPE_SECRET_KEY:sk_test_e2e123",
      "--var",
      "STRIPE_WEBHOOK_SECRET:whsec_e2e_only_not_a_real_secret",
      "--var",
      `STRIPE_API_BASE_URL:${googleStub.url}`,
      "--var",
      "STRIPE_PRICE_WEEK:price_week_e2e",
      "--var",
      "STRIPE_PRICE_MONTH:price_month_e2e",
      "--var",
      `VAPID_PUBLIC_KEY:${vapidPublic}`,
      "--var",
      `VAPID_PRIVATE_KEY:${vapidPrivate}`,
      "--var",
      "VAPID_SUBJECT:mailto:relay-e2e@example.test",
    ],
    cwd: root,
    env: {
      ...process.env,
      CI: "1",
      NO_COLOR: "1",
      WRANGLER_SEND_METRICS: "false",
    },
    stdout: "pipe",
    stderr: "pipe",
  });

  const decoder = new TextDecoder();

  const pump = async (stream: ReadableStream<Uint8Array>): Promise<void> => {
    for await (const chunk of stream) {
      logs += decoder.decode(chunk);
    }
  };

  if (worker.stdout instanceof ReadableStream) {
    void pump(worker.stdout);
  }

  if (worker.stderr instanceof ReadableStream) {
    void pump(worker.stderr);
  }

  processes.push(() => {
    worker?.kill();
  });

  await waitForWorker(120);
}

/**
 * Waits until the Worker answers, up to a number of half-second attempts.
 * @param attempts How many attempts remain.
 * @returns Nothing once the Worker is up.
 */
async function waitForWorker(attempts: number): Promise<void> {
  if (attempts === 0) {
    throw new Error(`wrangler dev did not start\n${logs}`);
  }

  try {
    const response = await fetch(`${base}/download`);

    if (response.ok) {
      return;
    }
  } catch {
    // Still starting.
  }

  await Bun.sleep(500);
  await waitForWorker(attempts - 1);
}

/**
 * Stops the Worker, so a test can prove the engine reconnects when it comes back.
 * @returns Nothing once the process has exited.
 */
async function stopWorker(): Promise<void> {
  worker?.kill();
  await worker?.exited;
  worker = null;
}

/**
 * Calls an admin route with the admin token.
 * @param path The admin route name.
 * @param body The JSON body.
 * @returns The response.
 */
async function adminCall(
  path: string,
  body: Record<string, string>,
): Promise<Response> {
  return await fetch(`${base}/v1/admin/${path}`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${ADMIN_TOKEN}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

/**
 * A loopback server that catches the engine's sign-in callback and yields the one-time code.
 * @returns The port, the code promise and a stop function.
 */
function startEngineCallback() {
  const { promise: code, resolve: resolveCode } =
    Promise.withResolvers<string>();

  const server = Bun.serve({
    port: 0,
    fetch(request) {
      const url = new URL(request.url);

      if (url.pathname !== "/auth/callback") {
        return new Response("not found", { status: 404 });
      }

      resolveCode(url.searchParams.get("code") ?? "");

      return new Response("ok");
    },
  });

  return {
    port: listeningPort(server),
    code,
    stop: async () => {
      await server.stop(true);
    },
  };
}

/**
 * Copies Set-Cookie values into a cookie jar.
 * @param jar The jar to fill.
 * @param response The response that carries the cookies.
 * @returns Nothing.
 */
function absorbCookies(jar: Map<string, string>, response: Response): void {
  for (const cookie of response.headers.getSetCookie()) {
    const pair = cookie.split(";")[0] ?? "";
    const equals = pair.indexOf("=");

    if (equals > 0) {
      jar.set(pair.slice(0, equals), pair.slice(equals + 1));
    }
  }
}

/**
 * @param jar The cookie jar.
 * @returns The Cookie header value.
 */
function cookieHeader(jar: Map<string, string>): string {
  return [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
}

/**
 * Signs a person in through the desktop flow and returns the device token the engine keeps.
 * @param email The Google account email.
 * @returns The device token.
 */

async function desktopDeviceToken(email: string): Promise<string> {
  expect((await adminCall("invite", { email })).status).toBe(200);

  googleStub.setEmail(email);

  const engine = startEngineCallback();
  const verifier = randomToken(32);
  const challenge = await pkceChallenge(verifier);
  const state = randomToken(16);
  const jar = new Map<string, string>();

  const start = await fetch(
    `${base}/desktop/sign-in?state=${state}&challenge=${challenge}&port=${String(engine.port)}`,
    { redirect: "manual" },
  );

  absorbCookies(jar, start);

  const authorize = await fetch(start.headers.get("location") ?? "", {
    redirect: "manual",
  });

  const callback = await fetch(authorize.headers.get("location") ?? "", {
    redirect: "manual",

    headers: { cookie: cookieHeader(jar) },
  });

  absorbCookies(jar, callback);

  const finish = await fetch(
    new URL(callback.headers.get("location") ?? "", base).toString(),
    {
      redirect: "manual",
      headers: { cookie: cookieHeader(jar) },
    },
  );

  expect(finish.status).toBe(302);

  await fetch(finish.headers.get("location") ?? "");

  const code = await engine.code;

  await engine.stop();

  const token = await fetch(`${base}/v1/desktop/token`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code, verifier }),
  });

  expect(token.status).toBe(200);

  return DesktopTokenResponseSchema.parse(await token.json()).token;
}

/**
 * Signs the phone in to the same account with the browser flow, and returns its session cookie jar.
 * @param email The same account email as the desktop.
 * @returns The cookie header for the phone's requests.
 */
async function phoneSessionCookie(email: string): Promise<string> {
  googleStub.setEmail(email);

  const jar = new Map<string, string>();
  const start = await fetch(`${base}/sign-in`, { redirect: "manual" });

  absorbCookies(jar, start);

  const authorize = await fetch(start.headers.get("location") ?? "", {
    redirect: "manual",
  });

  const callback = await fetch(authorize.headers.get("location") ?? "", {
    redirect: "manual",

    headers: { cookie: cookieHeader(jar) },
  });

  absorbCookies(jar, callback);

  return cookieHeader(jar);
}

interface WsSocket {
  on: (event: string, listener: (...args: never[]) => void) => void;
  send: (data: string) => void;
  close: () => void;
}

type WsConstructor = new (
  url: string,
  options: { headers: Record<string, string> },
) => WsSocket;

// The DOM lib hides the header option on Bun's WebSocket, so the test uses the same `ws` client the engine uses, and
// checks the constructor before use, as the engine's relay wiring does.
const WsClient = z
  .custom<WsConstructor>(
    (value) => Object.prototype.toString.call(value) === "[object Function]",
  )
  .parse(createRequire(import.meta.url)("ws"));

/**
 * Opens the phone's relay socket with its session cookie, as the browser does.
 * @param relayId The relay the phone joins.
 * @param cookie The phone's session cookie header.
 * @returns A promise for the open socket and the messages it receives.
 */
async function openPhoneSocket(relayId: string, cookie: string) {
  const received: string[] = [];
  const url = `${base.replace("http", "ws")}/v1/relay?role=phone&relayId=${encodeURIComponent(relayId)}`;
  const socket = new WsClient(url, { headers: { cookie } });

  socket.on("message", (data: Buffer, isBinary: boolean) => {
    if (!isBinary) {
      received.push(data.toString());
    }
  });

  await new Promise<void>((resolve, reject) => {
    socket.on("open", () => {
      resolve();
    });
    socket.on("error", () => {
      reject(new Error("the phone socket was refused"));
    });
  });

  return { socket, received };
}

/**
 * Waits until a condition holds, up to a deadline.
 * @param condition What to wait for.
 * @param timeoutMs How long to wait.
 * @returns Nothing once the condition holds.
 */
async function until(
  condition: () => boolean,
  timeoutMs: number,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const started = Date.now();

    const timer = setInterval(() => {
      if (condition()) {
        clearInterval(timer);
        resolve();
      } else if (Date.now() - started > timeoutMs) {
        clearInterval(timer);
        reject(new Error("the condition did not hold in time"));
      }
    }, 50);
  });
}

describe("§13 the phone relay against wrangler dev", () => {
  test("a desktop and a phone pair, the engine relays only allow-listed reads, pushes counts, and reconnects after a restart", async () => {
    googleStub = startFakeGoogle();
    await makeVapidKeys();
    workerPort = freePort();
    base = `http://127.0.0.1:${String(workerPort)}`;
    persistence = mkdtempSync(join(tmpdir(), "overture-relay-e2e-"));

    await startWorker();

    const deviceToken = await desktopDeviceToken(DESKTOP_EMAIL);
    const phoneCookie = await phoneSessionCookie(DESKTOP_EMAIL);

    // Pairing: the controller starts it, the phone finishes with the QR's secret, the person types the six digits.
    const store = (() => {
      let saved: { relayId: string; keyRaw: string } | null = null;

      return {
        load: () => saved,
        save: (value: { relayId: string; keyRaw: string }) => {
          saved = value;
        },
        clear: () => {
          saved = null;
        },
      };
    })();

    const holder = pairingHolder();

    const flow: PairingFlowDependencies = {
      serverOrigin: base,

      tokens: { get: () => deviceToken },
      fetchImpl: async (url, init) => await fetch(url, init),
    };

    const controller: PairingController = createPairingController({
      ...flow,
      store,

      holder,
    });

    const { qr } = await controller.start();
    const parsed = parsePairingQr(qr);

    if (!parsed.ok) {
      throw new Error("the desktop QR did not parse");
    }

    const phone = await generatePhoneKeyPair();

    const finish = await fetch(`${base}/v1/pair/finish`, {
      method: "POST",

      headers: { "content-type": "application/json", cookie: phoneCookie },
      body: JSON.stringify({
        relayId: parsed.payload.relayId,
        phonePublicKey: phone.publicKey,
        authKey: await authKeyOf(parsed.payload.pairingSecret),
      }),
    });

    expect(finish.status).toBe(200);

    const status = await controller.status();

    expect(status.state).toBe("confirm");

    if (status.state !== "confirm") {
      throw new Error("the pairing did not reach the six-digit step");
    }

    expect(await controller.confirm(status.code)).toBe(true);
    expect(holder.current()?.relayId).toBe(parsed.payload.relayId);

    // The phone derives the same relay key from the QR's secret and the desktop's public key.
    const phoneKey = await deriveRelayKey(
      phone.privateKey,
      parsed.payload.desktopPublicKey,
      parsed.payload.relayId,
      parsed.payload.pairingSecret,
    );

    // The engine's relay: real sockets, the device token as a bearer, answers from a stub local server.
    const answered: string[] = [];
    const attempts: string[] = [];

    const answer = async (
      method: "GET",
      path: string,
    ): Promise<LocalAnswer> => {
      answered.push(`${method} ${path}`);

      await Bun.sleep(0);

      return { status: 200, body: '{"summary":{}}' };
    };

    const relay = createRelayClient({
      serverOrigin: base,
      tokens: { get: () => deviceToken },
      pairing: () => holder.current(),
      answer,
      connect: (url, headers) => {
        attempts.push(url.split("?")[0] ?? "");

        return openDesktopSocket(url, headers);
      },
    });

    void relay.start();

    const phoneSocket = await openPhoneSocket(
      parsed.payload.relayId,
      phoneCookie,
    );

    const requestFrame = async (id: string, counter: number, path: string) =>
      JSON.stringify(
        await sealRelayEnvelope(
          phoneKey,
          {
            sender: "phone",
            relayId: parsed.payload.relayId,
            id,
            kind: "request",
            counter,
          },
          { method: "GET", path },
        ),
      );

    // An allowed read is answered and sealed to the phone.
    phoneSocket.socket.send(
      await requestFrame("req_today", 1, "/api/v1/today"),
    );
    await until(() => phoneSocket.received.length > 0, 5000);

    const reply = RelayEnvelopeSchema.parse(
      JSON.parse(phoneSocket.received[0] ?? "{}"),
    );

    const opened = await openRelayEnvelope(phoneKey, reply, 0, "desktop");

    expect(opened.ok).toBe(true);
    expect(answered).toEqual(["GET /api/v1/today"]);

    // A path outside the section 15 allow-list is refused, and the local server is never asked.
    phoneSocket.socket.send(
      await requestFrame("req_secret", 2, "/api/v1/mail/account"),
    );
    await until(() => phoneSocket.received.length > 1, 5000);

    expect(answered).toEqual(["GET /api/v1/today"]);

    // Counts go up with the device token, and the server answers the push call.
    const pushed = await sendCounts(flow, "ready", 2);

    expect(pushed.kind).toBe("sent");

    // The Worker restarts on the same storage; the engine reconnects by itself, and the phone can read again.
    await stopWorker();
    phoneSocket.socket.close();
    await Bun.sleep(1500);
    await startWorker();

    const rejoined = await openPhoneSocket(parsed.payload.relayId, phoneCookie);

    // A phone that gets no answer retries, so it sends a batch of requests with rising counters, one every two seconds.
    // A request sent before the desktop's socket is back is dropped by the server, which is why one send is not enough.
    const retries = await Promise.all(
      Array.from({ length: 30 }, async (_, index) =>
        requestFrame(`req_retry_${String(index)}`, index + 3, "/api/v1/today"),
      ),
    );

    let sent = 0;

    const resend = setInterval(() => {
      if (sent < retries.length) {
        rejoined.socket.send(retries[sent] ?? "");
        sent += 1;
      }
    }, 2000);

    try {
      await until(() => rejoined.received.length > 0, 90_000);
    } catch (error: unknown) {
      throw new Error(
        `no reconnect answer; sent=${String(sent)} attempts=${String(attempts.length)}; ${String(error)}\n${logs.slice(-3000)}`,
        { cause: error },
      );
    } finally {
      clearInterval(resend);
    }

    expect(answered.at(-1)).toBe("GET /api/v1/today");

    rejoined.socket.close();
    relay.stop();
  }, 240_000);
});

describe("cleanup", () => {
  test("stops the Worker and the stand-ins", async () => {
    await Promise.all(processes.map(async (stop) => stop()));
  });
});
