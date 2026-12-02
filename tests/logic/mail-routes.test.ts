/**
 * The mailbox routes and the pieces behind them (`docs/SPEC.md` §12, §15, §16).
 *
 * The setup screen needs four routes §15 does not name yet, plus the host parser, the rate limit on the
 * connection check and the check itself. Every route runs against a real migrated database and a real engine
 * server, and only the IMAP conversation is scripted.
 */

import { afterEach, describe, expect, test } from "bun:test";

import { z } from "zod";

import {
  MailAccountTestResultSchema,
  MailAccountViewSchema,
  MAIL_ENGINE_ROUTES,
} from "@overture/shared/api";
import { mailAccount } from "@overture/shared/db/desktop-schema";
import { startEngineServer } from "../../engine/src/api/server.ts";
import type { EngineServerHandle } from "../../engine/src/api/server.ts";
import { testMailboxConnection } from "../../engine/src/mail/connection-test.ts";
import { createRateLimiter } from "../../engine/src/mail/rate-limit.ts";
import { createMailAccountStore } from "../../engine/src/mail/account.ts";
import {
  DEFAULT_IMAPS_PORT,
  parseMailHost,
} from "../../engine/src/mail/host.ts";
import { ImapSession } from "../../engine/src/mail/imap/protocol.ts";
import type { ImapTransport } from "../../engine/src/mail/imap/protocol.ts";
import {
  fakeMailAppPassword,
  TEST_MAIL_HOST,
  TEST_MAILBOX,
} from "./fake-credentials.ts";
import { createHarness } from "./engine-fixtures.ts";
import type { EngineHarness } from "./engine-fixtures.ts";

const ErrorBodySchema = z.object({
  error: z.object({ code: z.string(), message: z.string() }),
});

const TOKEN = "test-token-0123456789-abcdefghijklmnopqrstuvwxyz";

const servers: EngineServerHandle[] = [];
const harnesses: EngineHarness[] = [];

/**
 * A scripted transport.
 *
 * @param lines The server's side of the conversation, in order.
 * @returns The transport the session speaks over.
 */
function scripted(lines: readonly string[]) {
  const pending = [...lines];

  const transport: ImapTransport = {
    close: async () => {
      await Promise.resolve();
    },
    readBytes: async (count: number) =>
      await Promise.resolve((pending.shift() ?? "").slice(0, count)),
    readLine: async () => {
      const line = pending.shift();

      if (line === undefined) {
        throw new Error("the scripted mailbox ran out of lines");
      }

      return await Promise.resolve(line);
    },
    write: async () => {
      await Promise.resolve();
    },
  };

  return transport;
}

const HAPPY = [
  "* OK fixture ready",
  "o1 OK LOGIN completed",
  "o2 OK [READ-ONLY] EXAMINE completed",
  "* BYE",
  "o3 OK LOGOUT completed",
];

interface Setup {
  engine: EngineHarness;
  server: EngineServerHandle;
}

/**
 * Starts an engine with the mailbox routes wired to the harness database.
 *
 * @param options Whether this build wires the mailbox routes at all.
 * @returns The harness and the running server.
 */
function setup(options: { withMail?: boolean } = {}): Setup {
  const engine = createHarness();

  const account = createMailAccountStore({
    database: engine.database,
    vault: engine.vault,
  });

  harnesses.push(engine);

  const server = startEngineServer({
    applications: engine.applications,
    bus: engine.bus,
    clock: engine.clock,
    database: engine.database,
    health: engine.health,
    logger: engine.logger,
    mail:
      options.withMail === false
        ? undefined
        : {
            account,
            testConnection: async () =>
              await Promise.resolve({
                ok: true,
                reason: `Connected to ${TEST_MAIL_HOST} and opened the inbox.`,
              }),
          },
    security: { allowedOrigins: [], token: TOKEN },
    store: engine.store,
    vault: engine.vault,
    version: "0.1.0",
  });

  servers.push(server);

  return { engine, server };
}

async function call(
  server: EngineServerHandle,
  path: string,
  init: RequestInit = {},
  authorized = true,
): Promise<Response> {
  const headers = new Headers(init.headers);

  if (authorized) {
    headers.set("authorization", `Bearer ${TOKEN}`);
  }

  if (init.body !== undefined) {
    headers.set("content-type", "application/json");
  }

  return await fetch(`${server.url}${path}`, { ...init, headers });
}

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(async (server) => await server.stop()),
  );

  for (const engine of harnesses.splice(0)) {
    engine.close();
  }
});

const MAILBOX = {
  appPassword: fakeMailAppPassword(),
  host: TEST_MAIL_HOST,
  user: TEST_MAILBOX,
};

describe("§15 mailbox route catalogue", () => {
  test("names the four routes the setup screen calls", () => {
    expect(MAIL_ENGINE_ROUTES).toEqual([
      { method: "GET", path: "/api/v1/mail-account" },
      { method: "PUT", path: "/api/v1/mail-account" },
      { method: "DELETE", path: "/api/v1/mail-account" },
      { method: "POST", path: "/api/v1/mail-account/test" },
    ]);
  });
});

describe("§12 mailbox host parsing", () => {
  test("defaults to 993 and keeps an explicit port", () => {
    expect(parseMailHost("imap.example.test")).toEqual({
      host: "imap.example.test",
      port: DEFAULT_IMAPS_PORT,
      secure: true,
    });
    expect(parseMailHost(" 127.0.0.1:1943 ")).toEqual({
      host: "127.0.0.1",
      port: 1943,
      secure: true,
    });
  });

  test("refuses anything that is not a host name with an optional port", () => {
    for (const raw of [
      "",
      " ",
      "http://imap.example.test",
      "imap gmail.com",
      "imap.example.test:0",
      "imap.example.test:70000",
      "imap.example.test:port",
      "user@imap.example.test",
    ]) {
      expect(parseMailHost(raw)).toBeNull();
    }
  });
});

describe("§12 connection-check rate limit", () => {
  test("allows three checks a minute and reports when the next is possible", () => {
    let clock = 0;

    const limiter = createRateLimiter({
      limit: 3,
      now: () => clock,
      windowMs: 60_000,
    });

    expect(limiter.take()).toBe(true);
    expect(limiter.take()).toBe(true);
    expect(limiter.take()).toBe(true);
    expect(limiter.take()).toBe(false);
    expect(limiter.retryAfterMs()).toBe(60_000);

    clock = 60_000;

    expect(limiter.take()).toBe(true);
  });
});

describe("§12 connection check", () => {
  const credentials = {
    appPassword: fakeMailAppPassword(),
    host: "127.0.0.1",
    port: 993,
    secure: true,
    user: TEST_MAILBOX,
  };

  test("answers ok after a real conversation, without echoing the server", async () => {
    const result = await testMailboxConnection({
      connect: async () => await ImapSession.open(scripted(HAPPY)),
      credentials,
    });

    expect(result.ok).toBe(true);
    expect(result.reason).toContain("127.0.0.1");
    expect(result.reason).not.toContain("fixture ready");
  });

  test("answers a plain-English refusal for a rejected app password", async () => {
    const result = await testMailboxConnection({
      connect: async () =>
        await ImapSession.open(
          scripted([
            "* OK fixture ready",
            "o1 NO [AUTHENTICATIONFAILED] Invalid credentials for mailbox",
          ]),
        ),
      credentials,
    });

    expect(result.ok).toBe(false);
    expect(result.reason).toContain("app password");
    expect(result.reason).not.toContain("AUTHENTICATIONFAILED");
  });

  test("answers a plain-English reason when the server does not answer", async () => {
    const result = await testMailboxConnection({
      connect: async () =>
        await new Promise<ImapSession>(() => {
          // Never answers: the check must give up on its own.
        }),
      credentials,
      timeoutMs: 5,
    });

    expect(result.ok).toBe(false);
    expect(result.reason).toContain("did not answer in time");
  });
});

describe("§15 mailbox routes", () => {
  test("requires the bearer token like every other engine route", async () => {
    const { server } = setup();

    expect((await call(server, "/api/v1/mail-account", {}, false)).status).toBe(
      401,
    );
  });

  test("starts unconnected, saves a mailbox and forgets it on request", async () => {
    const { engine, server } = setup();

    const initial = MailAccountViewSchema.parse(
      await (await call(server, "/api/v1/mail-account")).json(),
    );

    expect(initial).toEqual({
      configured: false,
      host: null,
      user: null,
    });

    const saved = MailAccountViewSchema.parse(
      await (
        await call(server, "/api/v1/mail-account", {
          body: JSON.stringify(MAILBOX),
          method: "PUT",
        })
      ).json(),
    );

    expect(saved).toEqual({
      configured: true,
      host: TEST_MAIL_HOST,
      user: TEST_MAILBOX,
    });

    const [row] = engine.database.db.select().from(mailAccount).all();

    expect(row?.appPassword).not.toContain(MAILBOX.appPassword);
    expect(row?.appPassword.startsWith("v1.")).toBe(true);

    const removed = MailAccountViewSchema.parse(
      await (
        await call(server, "/api/v1/mail-account", { method: "DELETE" })
      ).json(),
    );

    expect(removed.configured).toBe(false);
  });

  test("refuses a plaintext mailbox and a host that is not a host name", async () => {
    const { server } = setup();

    const plaintext = await call(server, "/api/v1/mail-account", {
      body: JSON.stringify({ ...MAILBOX, secure: false }),
      method: "PUT",
    });

    expect(plaintext.status).toBe(400);
    expect(
      ErrorBodySchema.parse(await plaintext.json()).error.message,
    ).toContain("TLS");

    const badHost = await call(server, "/api/v1/mail-account", {
      body: JSON.stringify({ ...MAILBOX, host: `http://${TEST_MAIL_HOST}` }),
      method: "PUT",
    });

    expect(badHost.status).toBe(400);
    expect(ErrorBodySchema.parse(await badHost.json()).error.message).toContain(
      "host",
    );

    const missing = await call(server, "/api/v1/mail-account", {
      body: JSON.stringify({ host: MAILBOX.host }),
      method: "PUT",
    });

    expect(missing.status).toBe(400);
  });

  test("checks the saved mailbox, then rate-limits the fourth check", async () => {
    const { server } = setup();

    await call(server, "/api/v1/mail-account", {
      body: JSON.stringify(MAILBOX),
      method: "PUT",
    });

    const first = MailAccountTestResultSchema.parse(
      await (
        await call(server, "/api/v1/mail-account/test", { method: "POST" })
      ).json(),
    );

    expect(first.ok).toBe(true);

    await call(server, "/api/v1/mail-account/test", { method: "POST" });
    await call(server, "/api/v1/mail-account/test", { method: "POST" });

    const limited = await call(server, "/api/v1/mail-account/test", {
      method: "POST",
    });

    expect(limited.status).toBe(429);
    expect(ErrorBodySchema.parse(await limited.json()).error.code).toBe(
      "mail_test_rate_limited",
    );
  });

  test("answers 503 when a build has not wired the mailbox", async () => {
    const { server } = setup({ withMail: false });

    expect((await call(server, "/api/v1/mail-account")).status).toBe(503);
    expect(
      (await call(server, "/api/v1/mail-account/test", { method: "POST" }))
        .status,
    ).toBe(503);
  });

  test("keeps the store's credentials pointing at the typed host", async () => {
    const { engine, server } = setup();

    await call(server, "/api/v1/mail-account", {
      body: JSON.stringify({ ...MAILBOX, host: "127.0.0.1:1943" }),
      method: "PUT",
    });

    const account = createMailAccountStore({
      database: engine.database,
      vault: engine.vault,
    });

    expect(account.credentials()).toEqual({
      appPassword: MAILBOX.appPassword,
      host: "127.0.0.1",
      port: 1943,
      secure: true,
      user: MAILBOX.user,
    });
  });
});
