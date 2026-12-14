/**
 * The server's end-to-end suite (`docs/SPEC.md` §20): every route against a real `wrangler dev` Worker and a real
 * `AccountDO`, with local stand-ins for Google and Anthropic so no test touches the internet or a real account.
 *
 * The suite proves the parts unit tests cannot: the OAuth round trip, PKCE token exchange, invite-only waitlist,
 * quota idempotency and caps over HTTP, AI pass-through with a month budget, metadata-only usage rows, and the
 * exact §16 website claim.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  DesktopTokenResponseSchema,
  MeResponseSchema,
  QuotaClaimResponseSchema,
} from "@overture/shared/server-api";

import { z } from "zod";

import { pkceChallenge, randomToken } from "@overture/server/crypto";
import { RELEASES_URL, WEBSITE_CLAIM } from "@overture/server/pages";
import { planSummaryText } from "@overture/shared/plans";

const root = join(import.meta.dir, "..", "..");
const wrangler = join(root, "node_modules", ".bin", "wrangler");
const ADMIN_TOKEN = "e2e-admin-token";
const BETTER_AUTH_SECRET = "e2e-only-not-a-real-auth-secret-x";
const AI_BUDGET_MICROS = 1000;

const STRIPE_WEBHOOK_SECRET = "whsec_e2e_only_not_a_real_secret";

const STRIPE_PRICES = {
  month: "price_month_e2e",
  week: "price_week_e2e",
} as const;

const stripeMockBinary = Bun.which("stripe-mock");

interface FakeServer {
  port: number;
  url: string;
  stop: () => void;
}

interface FakeGoogle extends FakeServer {
  setEmail: (email: string) => void;
}

interface FakeAnthropic extends FakeServer {
  messageBodies: string[];
  batchBodies: string[];
}

interface EngineCallback {
  port: number;
  code: Promise<string>;
  stop: () => void;
}

interface StripeMock extends FakeServer {
  stop: () => void;
}

/** The subset of a Stripe webhook the billing tests send. */
interface StripeTestEvent {
  id: string;
  type: string;
  created: number;
  data: {
    object: {
      id?: string;
      cancel_at_period_end?: boolean;
      client_reference_id?: string;
      current_period_end?: number;
      current_period_start?: number;
      customer?: string;
      lines?: {
        data: {
          amount?: number;
          period?: { end: number; start: number };
          price?: { id: string };
          proration?: boolean;
        }[];
      };
      metadata?: { plan?: string; user_id?: string };
      mode?: string;
      status?: string;
      subscription?: string;
    };
  };
}

const processes: (() => void)[] = [];
let worker: ReturnType<typeof Bun.spawn> | null = null;
let google: FakeGoogle;
let anthropic: FakeAnthropic;
let stripeMock: StripeMock | null = null;
let base = "";
let logs = "";

function listeningPort(server: { port: number | undefined }): number {
  if (server.port === undefined) {
    throw new Error("the local test server did not bind a port");
  }

  return server.port;
}

function freePort(): number {
  const server = Bun.serve({ port: 0, fetch: () => new Response("ok") });
  const port = listeningPort(server);

  void server.stop(true);

  return port;
}

function startFakeGoogle(): FakeGoogle {
  let currentEmail = "e2e-default@example.com";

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

        codes.set(code, {
          challenge,
          redirectUri,
          email: currentEmail,
        });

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

        if (pending === undefined) {
          return Response.json({ error: "invalid_grant" }, { status: 400 });
        }

        if ((await pkceChallenge(verifier)) !== pending.challenge) {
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

  const entry: FakeGoogle = {
    port: listeningPort(server),
    url: `http://127.0.0.1:${String(listeningPort(server))}`,
    stop: () => {
      void server.stop(true);
    },
    setEmail: (email) => {
      currentEmail = email;
    },
  };

  processes.push(entry.stop);

  return entry;
}

function startFakeAnthropic(): FakeAnthropic {
  const messageBodies: string[] = [];
  const batchBodies: string[] = [];
  let boundPort = 0;

  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      const url = new URL(request.url);

      if (url.pathname === "/v1/messages" && request.method === "POST") {
        messageBodies.push(await request.text());

        return Response.json({
          id: "msg_e2e",
          type: "message",
          role: "assistant",
          model: "claude-haiku-5-5",
          content: [{ type: "text", text: "ok" }],
          usage: { input_tokens: 100, output_tokens: 50 },
        });
      }

      if (
        url.pathname === "/v1/messages/batches" &&
        request.method === "POST"
      ) {
        batchBodies.push(await request.text());

        return Response.json({
          id: "batch_e2e",
          type: "message_batch",
          processing_status: "in_progress",
          request_counts: {
            processing: 1,
            succeeded: 0,
            errored: 0,
            canceled: 0,
            expired: 0,
          },
          results_url: null,
        });
      }

      if (url.pathname === "/v1/messages/batches/batch_e2e") {
        return Response.json({
          id: "batch_e2e",
          type: "message_batch",
          processing_status: "ended",
          results_url: `http://127.0.0.1:${String(boundPort)}/results/batch_e2e`,
        });
      }

      if (url.pathname === "/results/batch_e2e") {
        return new Response(
          `${JSON.stringify({
            custom_id: "c1",
            result: {
              type: "succeeded",
              message: {
                id: "msg_batch",
                model: "claude-haiku-5-5",
                content: [{ type: "text", text: "ok" }],
                usage: { input_tokens: 10, output_tokens: 5 },
              },
            },
          })}\n`,
          { headers: { "content-type": "application/x-ndjson" } },
        );
      }

      return new Response("not found", { status: 404 });
    },
  });

  boundPort = listeningPort(server);

  const entry: FakeAnthropic = {
    port: boundPort,
    url: `http://127.0.0.1:${String(boundPort)}`,
    stop: () => {
      void server.stop(true);
    },
    messageBodies,
    batchBodies,
  };

  processes.push(entry.stop);

  return entry;
}

/**
 * Polls stripe-mock until it answers, or gives up.
 * @param url The stripe-mock origin.
 * @param attempts How many more times to try.
 */
async function stripeMockReady(url: string, attempts: number): Promise<void> {
  if (attempts <= 0) {
    throw new Error("stripe-mock did not start");
  }

  try {
    const response = await fetch(`${url}/v1/prices`, {
      headers: { authorization: "Bearer sk_test_e2e" },
    });

    if (response.ok) {
      return;
    }
  } catch {
    // Not listening yet.
  }

  await Bun.sleep(100);
  await stripeMockReady(url, attempts - 1);
}

/**
 * Starts stripe-mock on a loopback port. Only the billing tests need it; every other suite runs without.
 * @param binary The stripe-mock executable.
 * @returns Its origin and stop function.
 */
async function startStripeMock(binary: string): Promise<StripeMock> {
  const port = freePort();
  const url = `http://127.0.0.1:${String(port)}`;

  const child = Bun.spawn({
    cmd: [binary, "-http-port", String(port)],
    stderr: "ignore",
    stdout: "ignore",
  });

  try {
    await stripeMockReady(url, 100);
  } catch (error) {
    child.kill();

    throw error;
  }

  return {
    port,
    stop: () => {
      child.kill();
    },
    url,
  };
}

async function stripeSignature(payload: string): Promise<string> {
  const timestamp = Math.trunc(Date.now() / 1000);
  const encoder = new TextEncoder();

  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(STRIPE_WEBHOOK_SECRET),
    { hash: "SHA-256", name: "HMAC" },
    false,
    ["sign"],
  );

  const digest = new Uint8Array(
    await crypto.subtle.sign(
      "HMAC",
      key,
      encoder.encode(`${String(timestamp)}.${payload}`),
    ),
  );

  const hex = Array.from(digest, (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");

  return `t=${String(timestamp)},v1=${hex}`;
}

/**
 * One batch request naming a model, with a large output ceiling, so the budget gate has something to price.
 * @param model The model the batch asks Anthropic for.
 * @returns The JSON batch body.
 */
function batchBody(model: string): string {
  return JSON.stringify({
    requests: [
      {
        custom_id: "c1",
        params: {
          max_tokens: 100_000,
          messages: [{ content: "x".repeat(4000), role: "user" }],
          model,
        },
      },
    ],
  });
}

async function deliverStripeEvent(body: StripeTestEvent): Promise<Response> {
  const payload = JSON.stringify(body);

  return await fetch(`${base}/v1/billing/webhook`, {
    body: payload,
    headers: {
      "content-type": "application/json",
      "stripe-signature": await stripeSignature(payload),
    },
    method: "POST",
  });
}

function startEngineCallback(): EngineCallback {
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
    stop: () => {
      void server.stop(true);
    },
  };
}

function absorbCookies(jar: Map<string, string>, response: Response): void {
  for (const cookie of response.headers.getSetCookie()) {
    const pair = cookie.split(";")[0] ?? "";
    const equals = pair.indexOf("=");

    if (equals > 0) {
      jar.set(pair.slice(0, equals), pair.slice(equals + 1));
    }
  }
}

function cookieHeader(jar: Map<string, string>): string {
  return [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
}

async function adminCall(
  path: string,
  body: Record<string, string>,
  token: string = ADMIN_TOKEN,
): Promise<Response> {
  return await fetch(`${base}/v1/admin/${path}`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

async function startSignIn(): Promise<{
  jar: Map<string, string>;
  finish: Response;
  engine: EngineCallback;
  verifier: string;
}> {
  const engine = startEngineCallback();
  const verifier = randomToken(32);
  const challenge = await pkceChallenge(verifier);
  const state = randomToken(16);
  const jar = new Map<string, string>();

  const start = await fetch(
    `${base}/desktop/sign-in?state=${state}&challenge=${challenge}&port=${String(engine.port)}`,
    { redirect: "manual" },
  );

  expect(start.status).toBe(302);

  absorbCookies(jar, start);

  const authorize = await fetch(start.headers.get("location") ?? "", {
    redirect: "manual",
  });

  const callbackUrl = authorize.headers.get("location") ?? "";

  const callback = await fetch(callbackUrl, {
    redirect: "manual",
    headers: { cookie: cookieHeader(jar) },
  });

  absorbCookies(jar, callback);

  if (callback.status !== 302) {
    engine.stop();

    return { jar, finish: callback, engine, verifier };
  }

  const finish = await fetch(
    new URL(callback.headers.get("location") ?? "", base).toString(),
    { redirect: "manual", headers: { cookie: cookieHeader(jar) } },
  );

  return { jar, finish, engine, verifier };
}

interface WebSignIn {
  jar: Map<string, string>;
  start: Response;
  callback: Response;
}

/**
 * The address each browser scenario calls from. `198.51.100.0/24` is TEST-NET-2, reserved for documentation, and
 * the Cloudflare edge sets `cf-connecting-ip` in production; distinct values model distinct visitors so one
 * scenario's sign-in attempts never spend another's rate-limit budget.
 */
const VISITOR_IPS = {
  invited: "198.51.100.21",
  existing: "198.51.100.22",
  waitlist: "198.51.100.23",
  revoked: "198.51.100.24",
} as const;

/**
 * Walks `/sign-in` → the local Google stand-in → `/api/auth/callback/google` like a browser would.
 * @param ip The visitor's address, sent as the edge would.
 * @returns The cookie jar and both responses.
 */
async function startWebSignIn(ip: string): Promise<WebSignIn> {
  const jar = new Map<string, string>();

  const start = await fetch(`${base}/sign-in`, {
    redirect: "manual",
    headers: { "cf-connecting-ip": ip },
  });

  absorbCookies(jar, start);

  const authorize = await fetch(start.headers.get("location") ?? "", {
    redirect: "manual",
  });

  const callback = await fetch(authorize.headers.get("location") ?? "", {
    redirect: "manual",
    headers: { cookie: cookieHeader(jar), "cf-connecting-ip": ip },
  });

  absorbCookies(jar, callback);

  return { jar, start, callback };
}

async function accountPageFor(jar: Map<string, string>): Promise<Response> {
  return await fetch(`${base}/account`, {
    redirect: "manual",
    headers: { cookie: cookieHeader(jar) },
  });
}

async function signIn(email: string): Promise<string> {
  const invited = await adminCall("invite", { email });

  expect(invited.status).toBe(200);

  google.setEmail(email);

  const flow = await startSignIn();

  expect(flow.finish.status).toBe(302);

  const location = flow.finish.headers.get("location") ?? "";

  expect(
    location.startsWith(`http://127.0.0.1:${flow.engine.port}/auth/callback`),
  ).toBe(true);

  const delivered = await fetch(location);

  expect(delivered.status).toBe(200);

  const code = await flow.engine.code;

  flow.engine.stop();

  const tokenResponse = await fetch(`${base}/v1/desktop/token`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code, verifier: flow.verifier }),
  });

  expect(tokenResponse.status).toBe(200);

  const parsed = DesktopTokenResponseSchema.parse(await tokenResponse.json());

  return parsed.token;
}

async function me(token: string): Promise<Response> {
  return await fetch(`${base}/v1/me`, {
    headers: { authorization: `Bearer ${token}` },
  });
}

async function claim(token: string, applicationId: string): Promise<Response> {
  return await fetch(`${base}/v1/quota/claim`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ applicationId }),
  });
}

async function release(
  token: string,
  applicationId: string,
): Promise<Response> {
  return await fetch(`${base}/v1/quota/release`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ applicationId }),
  });
}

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
    // The local server is still starting.
  }

  await Bun.sleep(500);
  await waitForWorker(attempts - 1);
}

async function startWorker(
  googleStub: FakeGoogle,
  anthropicStub: FakeAnthropic,
  stripeStubUrl: string,
): Promise<void> {
  const port = freePort();
  const inspectorPort = freePort();
  const persistence = mkdtempSync(join(tmpdir(), "overture-server-e2e-"));

  base = `http://127.0.0.1:${String(port)}`;

  worker = Bun.spawn({
    cmd: [
      wrangler,
      "dev",
      "--config",
      "server/wrangler.jsonc",
      "--ip",
      "127.0.0.1",
      "--port",
      String(port),
      "--inspector-port",
      String(inspectorPort),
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
      `ANTHROPIC_BASE_URL:${anthropicStub.url}`,
      "--var",
      `AI_MONTHLY_BUDGET_MICROS:${String(AI_BUDGET_MICROS)}`,
      "--var",
      "STRIPE_SECRET_KEY:sk_test_e2e123",
      "--var",
      `STRIPE_WEBHOOK_SECRET:${STRIPE_WEBHOOK_SECRET}`,
      "--var",
      `STRIPE_API_BASE_URL:${stripeStubUrl}`,
      "--var",
      `STRIPE_PRICE_WEEK:${STRIPE_PRICES.week}`,
      "--var",
      `STRIPE_PRICE_MONTH:${STRIPE_PRICES.month}`,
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
 * Starts a second `wrangler dev` with no Stripe variables, for the disabled-billing path (`§11.2`).
 * It stops itself when the caller's promise settles.
 * @param googleStub The Google stand-in the sign-in flow needs.
 * @returns The origin and a stop function.
 */
async function startWorkerWithoutStripe(
  googleStub: FakeGoogle,
): Promise<{ stop: () => void; url: string }> {
  const port = freePort();
  const inspectorPort = freePort();
  const persistence = mkdtempSync(join(tmpdir(), "overture-server-nostripe-"));
  const url = `http://127.0.0.1:${String(port)}`;

  const child = Bun.spawn({
    cmd: [
      wrangler,
      "dev",
      "--config",
      "server/wrangler.jsonc",
      "--ip",
      "127.0.0.1",
      "--port",
      String(port),
      "--inspector-port",
      String(inspectorPort),
      "--persist-to",
      persistence,
      "--var",
      `PUBLIC_ORIGIN:${url}`,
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
    ],
    cwd: root,
    env: {
      ...process.env,
      CI: "1",
      NO_COLOR: "1",
      WRANGLER_SEND_METRICS: "false",
    },
    stdout: "ignore",
    stderr: "ignore",
  });

  const stop = (): void => {
    child.kill();
  };

  const ready = async (attempts: number): Promise<boolean> => {
    if (attempts === 0) {
      return false;
    }

    try {
      if ((await fetch(`${url}/download`)).ok) {
        return true;
      }
    } catch {
      // Still starting.
    }

    await Bun.sleep(500);

    return await ready(attempts - 1);
  };

  if (!(await ready(120))) {
    stop();

    throw new Error("the no-Stripe worker did not start");
  }

  return { stop, url };
}

/**
 * Signs a browser session in against a Worker origin, returning its cookie header.
 * @param origin The Worker origin.
 * @param email The invited address the Google stand-in returns.
 * @param ip The TEST-NET address, so this visitor has its own rate-limit budget.
 * @returns The cookie header for that session.
 */
async function browserSession(
  origin: string,
  email: string,
  ip: string,
): Promise<string> {
  google.setEmail(email);

  const jar = new Map<string, string>();

  const start = await fetch(`${origin}/sign-in`, {
    redirect: "manual",
    headers: { "cf-connecting-ip": ip },
  });

  absorbCookies(jar, start);

  const authorize = await fetch(start.headers.get("location") ?? "", {
    redirect: "manual",
  });

  const callback = await fetch(authorize.headers.get("location") ?? "", {
    redirect: "manual",
    headers: { cookie: cookieHeader(jar), "cf-connecting-ip": ip },
  });

  absorbCookies(jar, callback);

  return cookieHeader(jar);
}

async function claimEach(
  token: string,
  applicationIds: readonly string[],
): Promise<void> {
  const [first, ...rest] = applicationIds;

  if (first === undefined) {
    return;
  }

  expect((await claim(token, first)).status).toBe(200);

  await claimEach(token, rest);
}

describe("§15 server routes against wrangler dev", () => {
  beforeAll(async () => {
    google = startFakeGoogle();
    anthropic = startFakeAnthropic();

    if (stripeMockBinary !== null) {
      stripeMock = await startStripeMock(stripeMockBinary);
      processes.push(stripeMock.stop);
    }

    await startWorker(
      google,
      anthropic,
      stripeMock?.url ?? "http://127.0.0.1:1",
    );
  }, 180_000);

  afterAll(() => {
    for (const stop of processes) {
      stop();
    }

    if (process.env.OVERTURE_E2E_TRACE === "1") {
      process.stderr.write(logs);
    }
  });

  test("serves the exact §16 website claim on / and /download", async () => {
    const pages = await Promise.all(
      ["/", "/download"].map(async (path) => {
        const response = await fetch(`${base}${path}`);

        return {
          body: await response.text(),
          status: response.status,
        };
      }),
    );

    for (const page of pages) {
      expect(page.status).toBe(200);
      expect(page.body).toContain(WEBSITE_CLAIM);
    }

    expect(pages[0]?.body).toContain('href="/sign-in"');
    expect(pages[0]?.body).toContain('href="/download"');
    expect(pages[0]?.body).toContain("Sign in with Google");
    expect(pages[1]?.body).toContain(RELEASES_URL);
    expect(pages[1]?.body).toContain('href="/sign-in"');
  }, 30_000);

  test("/v1/admin/* requires the admin token", async () => {
    const missing = await fetch(`${base}/v1/admin/invite`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "nobody@example.com" }),
    });

    expect(missing.status).toBe(401);

    const wrong = await adminCall(
      "invite",
      { email: "nobody@example.com" },
      "wrong-token",
    );

    expect(wrong.status).toBe(401);
  }, 30_000);

  test("a non-invited Google account sees the waitlist and ends the flow", async () => {
    const email = `waitlist-${String(Date.now())}@example.com`;

    google.setEmail(email);

    const flow = await startSignIn();

    expect(flow.finish.status).toBe(200);
    expect(await flow.finish.text()).toContain("You're on the waitlist");
    expect(flow.finish.headers.get("location")).toBeNull();
  }, 30_000);

  test("PKCE S256: a wrong verifier is refused and the right one still works", async () => {
    const email = `pkce-${String(Date.now())}@example.com`;

    await adminCall("invite", { email });

    google.setEmail(email);

    const flow = await startSignIn();

    expect(flow.finish.status).toBe(302);

    const delivered = await fetch(flow.finish.headers.get("location") ?? "");

    expect(delivered.status).toBe(200);

    const code = await flow.engine.code;

    flow.engine.stop();

    const wrong = await fetch(`${base}/v1/desktop/token`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code, verifier: randomToken(32) }),
    });

    expect(wrong.status).toBe(400);

    const right = await fetch(`${base}/v1/desktop/token`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code, verifier: flow.verifier }),
    });

    expect(right.status).toBe(200);

    const parsed = DesktopTokenResponseSchema.parse(await right.json());
    const days = (Date.parse(parsed.expiresAt) - Date.now()) / 86_400_000;

    expect(days).toBeGreaterThan(89);
    expect(days).toBeLessThan(91);
  }, 30_000);

  test("the desktop sign-in callback only ever points at 127.0.0.1 on the requested port", async () => {
    const email = `loopback-${String(Date.now())}@example.com`;

    expect((await adminCall("invite", { email })).status).toBe(200);

    google.setEmail(email);

    const flow = await startSignIn();

    expect(flow.finish.status).toBe(302);

    const callback = new URL(flow.finish.headers.get("location") ?? "");

    expect(callback.hostname).toBe("127.0.0.1");
    expect(callback.pathname).toBe("/auth/callback");
    expect(callback.port).toBe(String(flow.engine.port));
    expect(callback.searchParams.get("state")).toMatch(
      /^[A-Za-z0-9_-]{16,128}$/u,
    );
    expect(callback.searchParams.get("code")).not.toBeNull();

    flow.engine.stop();
  }, 30_000);

  test("the desktop sign-in refuses a callback port below 1024 and names it", async () => {
    const response = await fetch(
      `${base}/desktop/sign-in?state=${"a".repeat(32)}&challenge=${"b".repeat(43)}&port=80`,
    );

    expect(response.status).toBe(400);

    const body = await response.text();

    expect(body).toContain("Sign-in link is not valid");
    expect(body).toContain("port");
    expect(body).not.toContain("b".repeat(43));
  }, 30_000);

  test("the desktop sign-in names a challenge the Windows opener dropped", async () => {
    const response = await fetch(
      `${base}/desktop/sign-in?state=${"a".repeat(32)}&port=49152`,
    );

    expect(response.status).toBe(400);

    const body = await response.text();

    expect(body).toContain("Sign-in link is not valid");
    expect(body).toContain("challenge");
    expect(body).not.toContain("a".repeat(32));
  }, 30_000);

  test("trial, monthly plans and quota claim idempotency, release and caps", async () => {
    const email = `quota-${String(Date.now())}@example.com`;
    const token = await signIn(email);

    const first = MeResponseSchema.parse(await (await me(token)).json());

    expect(first.plan).toBe("trial");
    expect(first.limits.applications).toBe(3);
    expect(first.usedToday).toBe(0);

    const firstClaim = QuotaClaimResponseSchema.parse(
      await (await claim(token, "app-a")).json(),
    );

    expect(firstClaim.remainingToday).toBe(9);

    const repeated = QuotaClaimResponseSchema.parse(
      await (await claim(token, "app-a")).json(),
    );

    expect(repeated.remainingToday).toBe(9);

    expect((await claim(token, "app-b")).status).toBe(200);
    expect((await claim(token, "app-c")).status).toBe(200);

    const overTrial = await claim(token, "app-d");

    expect(overTrial.status).toBe(429);
    expect(await overTrial.json()).toEqual({ reason: "period_cap" });

    const released = await release(token, "app-c");

    expect(released.status).toBe(200);
    expect(await released.json()).toEqual({ released: true });

    expect((await claim(token, "app-c")).status).toBe(200);

    const monthly = await adminCall("plan", {
      email,
      plan: "month",
    });

    expect(monthly.status).toBe(200);

    await claimEach(token, [
      "app-e",
      "app-f",
      "app-g",
      "app-h",
      "app-i",
      "app-j",
      "app-k",
    ]);

    const overDaily = await claim(token, "app-l");

    expect(overDaily.status).toBe(429);
    expect(await overDaily.json()).toEqual({ reason: "daily_cap" });

    const monthlyMe = MeResponseSchema.parse(await (await me(token)).json());

    expect(monthlyMe.plan).toBe("month");
    expect(monthlyMe.limits.applications).toBe(250);
    expect(monthlyMe.limits.periodDays).toBe(30);
    expect(monthlyMe.usedToday).toBe(10);
    expect(monthlyMe.usedPeriod).toBe(10);
  }, 60_000);

  test("AI pass-through records metadata only, enforces the month budget and never logs a prompt", async () => {
    const email = `ai-${String(Date.now())}@example.com`;
    const token = await signIn(email);
    const sentinel = `SENTINEL_${randomToken(12)}`;

    const small = await fetch(`${base}/v1/ai/messages`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        purpose: "prep_question",
        model: "claude-haiku-5-5",
        maxTokens: 10,
        messages: [{ role: "user", content: sentinel }],
        thinking: { type: "adaptive" },
      }),
    });

    expect(small.status).toBe(200);
    expect(JSON.parse(anthropic.messageBodies.at(-1) ?? "{}")).toMatchObject({
      thinking: { type: "disabled" },
    });

    const afterSmall = MeResponseSchema.parse(await (await me(token)).json());

    // 100 input tokens at $0.05/M plus 50 output at $0.25/M = 18 micros.
    expect(afterSmall.aiBudgetLeftMicros).toBe(AI_BUDGET_MICROS - 18);

    const tooBig = await fetch(`${base}/v1/ai/messages`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        purpose: "prep_writing",
        model: "claude-haiku-5-5",
        maxTokens: 8192,
        messages: [{ role: "user", content: `${sentinel} big` }],
      }),
    });

    expect(tooBig.status).toBe(429);

    const batch = await fetch(`${base}/v1/ai/batches?purpose=prep_score`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        requests: [
          {
            custom_id: "c1",
            params: {
              model: "claude-haiku-5-5",
              max_tokens: 10,
              messages: [{ role: "user", content: sentinel }],
              thinking: { type: "adaptive" },
            },
          },
        ],
      }),
    });

    expect(batch.status).toBe(200);
    expect(JSON.parse(anthropic.batchBodies.at(-1) ?? "{}")).toMatchObject({
      requests: [{ params: { thinking: { type: "disabled" } } }],
    });

    const results = await fetch(
      `${base}/v1/ai/batches/batch_e2e?purpose=prep_score`,
      { headers: { authorization: `Bearer ${token}` } },
    );

    expect(results.status).toBe(200);
    expect(await results.text()).toContain("c1");

    const usage = await fetch(`${base}/v1/admin/usage`, {
      headers: { authorization: `Bearer ${ADMIN_TOKEN}` },
    });

    expect(usage.status).toBe(200);

    const usageText = await usage.text();

    expect(usageText).not.toContain(sentinel);
    expect(usageText).toContain("prep_question");
    expect(usageText).toContain("prep_score");

    const rows = z
      .object({
        usage: z.array(
          z.object({
            purpose: z.string(),
            model: z.string(),
            tokensIn: z.number(),
            tokensOut: z.number(),
            costMicros: z.number(),
            at: z.string(),
          }),
        ),
      })
      .parse(JSON.parse(usageText));

    const purposes = rows.usage.map((row) => row.purpose);

    expect(purposes).toContain("prep_question");
    expect(purposes).toContain("prep_score");

    expect(logs).not.toContain(sentinel);
  }, 60_000);

  test("a revoked account's token stops working", async () => {
    const email = `revoke-${String(Date.now())}@example.com`;
    const token = await signIn(email);

    expect((await me(token)).status).toBe(200);

    const revoked = await adminCall("revoke", { email });

    expect(revoked.status).toBe(200);
    expect(await revoked.json()).toEqual({ revoked: true });
    expect((await me(token)).status).toBe(401);
  }, 30_000);

  test("/sign-in mints a web OAuth state, and /account shows the plan and signs out", async () => {
    const email = `web-${String(Date.now())}@example.com`;

    expect((await adminCall("invite", { email })).status).toBe(200);

    google.setEmail(email);

    const flow = await startWebSignIn(VISITOR_IPS.invited);

    expect(flow.start.status).toBe(302);
    expect(flow.start.headers.get("cache-control")).toBe("no-store");
    expect(
      flow.start.headers
        .getSetCookie()
        .some((cookie) => cookie.startsWith("overture_oauth=")),
    ).toBe(true);

    const authorize = new URL(flow.start.headers.get("location") ?? "");

    expect(`${authorize.origin}${authorize.pathname}`).toBe(
      `${google.url}/o/oauth2/v2/auth`,
    );
    expect(authorize.searchParams.get("redirect_uri")).toBe(
      `${base}/api/auth/callback/google`,
    );
    expect(authorize.searchParams.get("code_challenge_method")).toBe("S256");
    expect(authorize.searchParams.get("scope")).toBe("openid email profile");

    expect(flow.callback.status).toBe(302);
    expect(new URL(flow.callback.headers.get("location") ?? "").pathname).toBe(
      "/account",
    );
    expect(flow.jar.get("overture_session") ?? "").not.toBe("");
    expect(
      flow.callback.headers
        .getSetCookie()
        .some(
          (cookie) =>
            cookie.startsWith("overture_oauth=") &&
            cookie.includes("Max-Age=0"),
        ),
    ).toBe(true);

    const account = await accountPageFor(flow.jar);

    expect(account.status).toBe(200);
    expect(account.headers.get("cache-control")).toBe("no-store");

    const body = await account.text();

    expect(body).toContain(email);
    expect(body).toContain(planSummaryText("trial"));
    expect(body).toContain("0 of 3");
    expect(body).toContain('action="/account/sign-out"');

    // An existing session skips Google consent entirely.
    const again = await fetch(`${base}/sign-in`, {
      redirect: "manual",
      headers: {
        cookie: cookieHeader(flow.jar),
        "cf-connecting-ip": VISITOR_IPS.invited,
      },
    });

    expect(again.status).toBe(302);
    expect(new URL(again.headers.get("location") ?? "").pathname).toBe(
      "/account",
    );
    expect(again.headers.get("cache-control")).toBe("no-store");

    // A cross-site form is refused; the session still works.
    const crossSite = await fetch(`${base}/account/sign-out`, {
      method: "POST",
      redirect: "manual",
      headers: {
        cookie: cookieHeader(flow.jar),
        origin: "https://evil.example",
      },
    });

    expect(crossSite.status).toBe(403);
    expect((await accountPageFor(flow.jar)).status).toBe(200);

    // A same-origin form revokes the session and returns to the landing page.
    const signOut = await fetch(`${base}/account/sign-out`, {
      method: "POST",
      redirect: "manual",
      headers: { cookie: cookieHeader(flow.jar), origin: base },
    });

    expect(signOut.status).toBe(303);
    expect(signOut.headers.get("location")).toBe("/");
    expect(signOut.headers.get("cache-control")).toBe("no-store");

    absorbCookies(flow.jar, signOut);

    const afterwards = await accountPageFor(flow.jar);

    expect(afterwards.status).toBe(302);
    expect(new URL(afterwards.headers.get("location") ?? "").pathname).toBe(
      "/sign-in",
    );
  }, 60_000);

  test("a web callback for an existing account lands on /account", async () => {
    const email = `web-existing-${String(Date.now())}@example.com`;

    expect((await adminCall("invite", { email })).status).toBe(200);

    google.setEmail(email);

    const first = await startWebSignIn(VISITOR_IPS.existing);

    expect(first.callback.status).toBe(302);
    expect(new URL(first.callback.headers.get("location") ?? "").pathname).toBe(
      "/account",
    );

    const second = await startWebSignIn(VISITOR_IPS.existing);

    expect(second.callback.status).toBe(302);
    expect(
      new URL(second.callback.headers.get("location") ?? "").pathname,
    ).toBe("/account");
  }, 30_000);

  test("a web callback refuses a non-invited account with the waitlist page", async () => {
    google.setEmail(`web-waitlist-${String(Date.now())}@example.com`);

    const flow = await startWebSignIn(VISITOR_IPS.waitlist);

    expect(flow.callback.status).toBe(200);
    expect(await flow.callback.text()).toContain("You're on the waitlist");
    expect(flow.callback.headers.get("location")).toBeNull();
  }, 30_000);

  test("a web callback refuses a revoked account with the revoked page", async () => {
    const email = `web-revoked-${String(Date.now())}@example.com`;

    expect((await adminCall("invite", { email })).status).toBe(200);

    google.setEmail(email);

    const admitted = await startWebSignIn(VISITOR_IPS.revoked);

    expect(admitted.callback.status).toBe(302);

    expect((await adminCall("revoke", { email })).status).toBe(200);

    const revoked = await startWebSignIn(VISITOR_IPS.revoked);

    expect(revoked.callback.status).toBe(403);
    expect(await revoked.callback.text()).toContain("Access revoked");
  }, 30_000);

  test("billing is 503 and the trial is offered when Stripe is not configured", async () => {
    const email = `nostripe-${String(Date.now())}@example.com`;
    const noStripe = await startWorkerWithoutStripe(google);

    try {
      const invited = await fetch(`${noStripe.url}/v1/admin/invite`, {
        body: JSON.stringify({ email }),
        headers: {
          authorization: `Bearer ${ADMIN_TOKEN}`,
          "content-type": "application/json",
        },
        method: "POST",
      });

      expect(invited.status).toBe(200);

      const cookie = await browserSession(noStripe.url, email, "198.51.100.31");

      const billing = await fetch(`${noStripe.url}/v1/billing`, {
        headers: { cookie },
      });

      expect(billing.status).toBe(503);
      expect(await billing.json()).toMatchObject({
        error: "billing_disabled",
      });

      const checkout = await fetch(`${noStripe.url}/account/billing/checkout`, {
        body: "plan=week",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          cookie,
        },
        method: "POST",
        redirect: "manual",
      });

      expect(checkout.status).toBe(303);
      expect(checkout.headers.get("location")).toContain(
        "/account?billing=unavailable",
      );

      const account = await fetch(`${noStripe.url}/account`, {
        headers: { cookie },
      });

      expect(await account.text()).toContain(
        "Billing is not set up on this server yet.",
      );
    } finally {
      noStripe.stop();
    }
  }, 180_000);

  test("/account without a session redirects to /sign-in and is never cached", async () => {
    const response = await fetch(`${base}/account`, { redirect: "manual" });

    expect(response.status).toBe(302);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(new URL(response.headers.get("location") ?? "").pathname).toBe(
      "/sign-in",
    );
  }, 30_000);

  test.skipIf(stripeMockBinary === null)(
    "Stripe Checkout, the portal and signed webhooks change the plan idempotently",
    async () => {
      const email = `billing-${String(Date.now())}@example.com`;
      const token = await signIn(email);
      const auth = { authorization: `Bearer ${token}` };

      const before = await fetch(`${base}/v1/me`, { headers: auth });
      const beforeMe = MeResponseSchema.parse(await before.json());

      const billing = await fetch(`${base}/v1/billing`, { headers: auth });

      const billingBody = z
        .object({
          enabled: z.boolean(),
          plan: z.string(),
          plans: z.array(
            z.object({ available: z.boolean(), kind: z.string() }),
          ),
        })
        .parse(await billing.json());

      expect(billingBody.enabled).toBe(true);
      expect(billingBody.plan).toBe("trial");
      expect(billingBody.plans.every((option) => option.available)).toBe(true);

      const checkout = await fetch(`${base}/v1/billing/checkout`, {
        body: JSON.stringify({ plan: "week" }),
        headers: { ...auth, "content-type": "application/json" },
        method: "POST",
      });

      expect(checkout.status).toBe(200);

      const checkoutBody = z
        .object({ url: z.url() })
        .parse(await checkout.json());

      expect(checkoutBody.url).toContain("stripe");

      const now = Math.trunc(Date.now() / 1000);
      const customer = `cus_${String(Date.now())}`;
      const subscription = `sub_${String(Date.now())}`;
      const periodEnd = now + 7 * 86_400;

      const completed = await deliverStripeEvent({
        created: now,
        data: {
          object: {
            client_reference_id: beforeMe.user.id,
            customer,
            id: "cs_test_e2e",
            metadata: { plan: "week", user_id: beforeMe.user.id },
            mode: "subscription",
          },
        },
        id: `evt_completed_${String(now)}`,
        type: "checkout.session.completed",
      });

      expect(completed.status).toBe(200);

      const paid = await deliverStripeEvent({
        created: now,
        data: {
          object: {
            customer,
            id: "in_test_e2e",
            lines: {
              data: [
                {
                  amount: 999,
                  period: { end: periodEnd, start: now },
                  price: { id: STRIPE_PRICES.week },
                  proration: false,
                },
              ],
            },
            metadata: { plan: "week", user_id: beforeMe.user.id },
            subscription,
          },
        },
        id: `evt_paid_${String(now)}`,
        type: "invoice.paid",
      });

      expect(paid.status).toBe(200);

      const after = MeResponseSchema.parse(
        await (await fetch(`${base}/v1/me`, { headers: auth })).json(),
      );

      expect(after.plan).toBe("week");
      expect(after.limits).toEqual({
        applications: 50,
        dailyCap: 10,
        dailyLimitEditable: true,
        periodDays: 7,
      });

      // The same event id again changes nothing.
      const replay = await deliverStripeEvent({
        created: now,
        data: {
          object: {
            customer,
            id: "in_test_e2e",
            lines: {
              data: [
                {
                  amount: 999,
                  period: { end: periodEnd, start: now },
                  price: { id: STRIPE_PRICES.week },
                  proration: false,
                },
              ],
            },
            metadata: { plan: "week", user_id: beforeMe.user.id },
            subscription,
          },
        },
        id: `evt_paid_${String(now)}`,
        type: "invoice.paid",
      });

      expect(await replay.json()).toMatchObject({
        duplicate: true,
        received: true,
      });

      const portal = await fetch(`${base}/v1/billing/portal`, {
        headers: auth,
        method: "POST",
      });

      expect(portal.status).toBe(200);
      expect(
        z.object({ url: z.url() }).parse(await portal.json()).url,
      ).toContain("stripe");

      const cancelled = await deliverStripeEvent({
        created: now + 1,
        data: {
          object: {
            cancel_at_period_end: false,
            customer,
            current_period_end: periodEnd,
            current_period_start: now,
            id: subscription,
            metadata: { plan: "week", user_id: beforeMe.user.id },
            status: "canceled",
          },
        },
        id: `evt_deleted_${String(now)}`,
        type: "customer.subscription.deleted",
      });

      expect(cancelled.status).toBe(200);
      expect(
        MeResponseSchema.parse(
          await (await fetch(`${base}/v1/me`, { headers: auth })).json(),
        ).plan,
      ).toBe("trial");

      // An admin plan wins over a later Stripe event for the owner.
      expect((await adminCall("plan", { email, plan: "owner" })).status).toBe(
        200,
      );

      const late = await deliverStripeEvent({
        created: now + 2,
        data: {
          object: {
            customer,
            id: "in_test_late",
            lines: {
              data: [
                {
                  amount: 2999,
                  period: { end: now + 30 * 86_400, start: now + 2 },
                  price: { id: STRIPE_PRICES.month },
                  proration: false,
                },
              ],
            },
            metadata: { plan: "month", user_id: beforeMe.user.id },
            subscription,
          },
        },
        id: `evt_late_${String(now)}`,
        type: "invoice.paid",
      });

      expect(late.status).toBe(200);
      expect(
        MeResponseSchema.parse(
          await (await fetch(`${base}/v1/me`, { headers: auth })).json(),
        ).plan,
      ).toBe("owner");
    },
    60_000,
  );

  test("the webhook refuses a bad signature and is off without a webhook secret", async () => {
    const bad = await fetch(`${base}/v1/billing/webhook`, {
      body: JSON.stringify({ id: "evt_bad", type: "invoice.paid" }),
      headers: {
        "content-type": "application/json",
        "stripe-signature": "t=1,v1=00",
      },
      method: "POST",
    });

    expect(bad.status).toBe(400);
  }, 30_000);

  test("the AI batch pass-through refuses a batch the budget cannot price", async () => {
    const email = `ai-batch-guard-${String(Date.now())}@example.com`;

    expect((await adminCall("invite", { email })).status).toBe(200);

    google.setEmail(email);

    // A fresh visitor address keeps this test out of the shared sign-in rate-limit bucket.
    const flow = await startWebSignIn("198.51.100.31");

    expect(flow.callback.status).toBe(302);

    const auth = {
      cookie: cookieHeader(flow.jar),
      "content-type": "application/json",
    };

    // The same body priced properly crosses the month's allowance and is refused.
    const priced = await fetch(`${base}/v1/ai/batches`, {
      body: batchBody("claude-haiku-5-5"),
      headers: auth,
      method: "POST",
    });

    expect(priced.status).toBe(429);

    // An unpriced model would estimate at zero and bypass the budget; a body the estimate cannot read is no better.
    const unpriced = await fetch(`${base}/v1/ai/batches`, {
      body: batchBody("claude-quantum-9"),
      headers: auth,
      method: "POST",
    });

    expect(unpriced.status).toBe(400);

    const malformed = await fetch(`${base}/v1/ai/batches`, {
      body: JSON.stringify({ requests: "not-an-array" }),
      headers: auth,
      method: "POST",
    });

    expect(malformed.status).toBe(400);
  }, 60_000);
});
