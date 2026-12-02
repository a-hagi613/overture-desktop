/**
 * The account route contract (`docs/design/workday-sf-accounts.md` §4.3, §10 test order 8).
 *
 * The UI slice calls one state-changing endpoint and reads the additive `account` block on the detail. Errors are
 * typed codes with no email, tenant secret or page text in the body.
 */

import { afterEach, describe, expect, test } from "bun:test";

import {
  ACCOUNT_ENGINE_ROUTES,
  AccountCreateRequestSchema,
  AccountCreateResponseSchema,
  ApplicationDetailSchema,
} from "@overture/shared/api";
import type { AccountBlock } from "@overture/shared/api";

import { startEngineServer } from "../../engine/src/api/server.ts";
import type { EngineServerHandle } from "../../engine/src/api/server.ts";
import { AccountFlowError } from "../../engine/src/ats/accounts/flow.ts";
import type { AccountRunResult } from "../../engine/src/ats/accounts/flow.ts";
import type { TenantAccountService } from "../../engine/src/ats/accounts/service.ts";
import { createHarness } from "./engine-fixtures.ts";
import type { EngineHarness } from "./engine-fixtures.ts";

const TOKEN = "test-token-0123456789-abcdefghijklmnopqrstuvwxyz";
const SHELL_ORIGIN = "http://127.0.0.1:5173";

const servers: EngineServerHandle[] = [];
const harnesses: EngineHarness[] = [];

function harness(): EngineHarness {
  const created = createHarness();

  harnesses.push(created);

  return created;
}

function startApi(
  engine: EngineHarness,
  accounts: TenantAccountService,
): EngineServerHandle {
  const server = startEngineServer({
    accounts,
    applications: engine.applications,
    bus: engine.bus,
    clock: engine.clock,
    database: engine.database,
    health: engine.health,
    logger: engine.logger,
    security: { token: TOKEN, allowedOrigins: [SHELL_ORIGIN] },
    store: engine.store,
    vault: engine.vault,
    version: "0.1.0",
  });

  servers.push(server);

  return server;
}

function headers(): Headers {
  const values = new Headers();

  values.set("authorization", `Bearer ${TOKEN}`);
  values.set("content-type", "application/json");
  values.set("origin", SHELL_ORIGIN);

  return values;
}

async function call(
  server: EngineServerHandle,
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  return await fetch(`${server.url}${path}`, { ...init, headers: headers() });
}

/**
 * A service whose request can be scripted to throw one typed refusal, or to run cleanly.
 *
 * @param options The refusal and the detail block the read returns.
 * @returns The fake service.
 */
function fakeService(options: {
  thrown?: AccountFlowError;
  block?: AccountBlock | null;
  run?: () => Promise<AccountRunResult>;
}): TenantAccountService {
  return {
    request: () => {
      if (options.thrown !== undefined) {
        throw options.thrown;
      }

      return {
        run:
          options.run?.() ??
          Promise.resolve({
            outcome: "created" as const,
            formRead: { detail: "", kind: "unavailable" as const },
          }),
      };
    },
    signIn: async () =>
      await Promise.resolve({ outcome: "failed", reason: "unknown" }),
    view: () => options.block ?? null,
  };
}

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(async (server) => await server.stop()),
  );

  for (const engine of harnesses.splice(0)) {
    engine.close();
  }
});

describe("§4.3 account route", () => {
  test("declares one additive route", () => {
    expect(ACCOUNT_ENGINE_ROUTES).toEqual([
      { method: "POST", path: "/api/v1/applications/:id/account" },
    ]);
  });

  test("accepts the consent body and answers 202 creating", async () => {
    const engine = harness();
    const seeded = engine.seed({ ats: "workday", state: "discovered" });
    const server = startApi(engine, fakeService({}));

    const response = await call(
      server,
      `/api/v1/applications/${seeded.applicationId}/account`,
      {
        body: JSON.stringify({ acceptTerms: true, consent: "create-account" }),
        method: "POST",
      },
    );

    expect(response.status).toBe(202);
    expect(AccountCreateResponseSchema.parse(await response.json())).toEqual({
      state: "creating",
    });
  });

  test("answers 422 when the terms were not accepted and nothing ran", async () => {
    const engine = harness();
    const seeded = engine.seed({ ats: "workday", state: "discovered" });
    const server = startApi(engine, fakeService({}));

    const response = await call(
      server,
      `/api/v1/applications/${seeded.applicationId}/account`,
      {
        body: JSON.stringify({ acceptTerms: false, consent: "create-account" }),
        method: "POST",
      },
    );

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({
      error: { code: "terms_not_accepted" },
    });
  });

  for (const [code, status] of [
    ["account_not_discovered", 409],
    ["account_exists", 409],
    ["account_in_flight", 409],
    ["account_rate_limited", 429],
  ] as const) {
    test(`maps ${code} to ${String(status)}`, async () => {
      const engine = harness();
      const seeded = engine.seed({ ats: "workday", state: "discovered" });

      const server = startApi(
        engine,
        fakeService({
          thrown: new AccountFlowError(status, code, 60_000),
        }),
      );

      const response = await call(
        server,
        `/api/v1/applications/${seeded.applicationId}/account`,
        {
          body: JSON.stringify({
            acceptTerms: true,
            consent: "create-account",
          }),
          method: "POST",
        },
      );

      expect(response.status).toBe(status);
      expect(await response.json()).toMatchObject({ error: { code } });

      if (status === 429) {
        expect(response.headers.get("retry-after")).toBe("60");
      }
    });
  }

  test("the error body never carries the account email", async () => {
    const engine = harness();
    const seeded = engine.seed({ ats: "workday", state: "discovered" });

    const server = startApi(
      engine,
      fakeService({
        thrown: new AccountFlowError(409, "account_exists"),
      }),
    );

    const response = await call(
      server,
      `/api/v1/applications/${seeded.applicationId}/account`,
      {
        body: JSON.stringify({ acceptTerms: true, consent: "create-account" }),
        method: "POST",
      },
    );

    expect(await response.text()).not.toContain("@");
  });
});

describe("§4.3 additive detail block", () => {
  test("exposes the account block and no password", async () => {
    const engine = harness();
    const seeded = engine.seed({ ats: "workday", state: "discovered" });

    const block: AccountBlock = {
      email: "alex@example.test",
      employer: "Sample Company",
      reason: null,
      state: "needs_person",
    };

    const server = startApi(engine, fakeService({ block }));

    const response = await call(
      server,
      `/api/v1/applications/${seeded.applicationId}`,
    );

    const detail = ApplicationDetailSchema.parse(await response.json());

    expect(detail.account).toEqual(block);
    expect(JSON.stringify(detail)).not.toContain("password");
  });
});

describe("account request schema", () => {
  test("requires the literal consent string and a boolean", () => {
    expect(
      AccountCreateRequestSchema.safeParse({
        acceptTerms: true,
        consent: "create-account",
      }).success,
    ).toBe(true);
    expect(
      AccountCreateRequestSchema.safeParse({ acceptTerms: true }).success,
    ).toBe(false);
    expect(
      AccountCreateRequestSchema.safeParse({
        acceptTerms: true,
        consent: "something-else",
      }).success,
    ).toBe(false);
  });
});
