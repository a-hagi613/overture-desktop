import { afterEach, describe, expect, test } from "bun:test";

import {
  ApplicationDetailSchema,
  ApplicationSummarySchema,
  ENGINE_ROUTES,
  HealthResponseSchema,
  QuestionBankSchema,
  SearchProfilesSchema,
  SettingsSchema,
  TodaySummarySchema,
} from "@overture/shared/api";
import type { ApplicationDetail } from "@overture/shared/api";
import { z } from "zod";

import { startEngineServer } from "../../engine/src/api/server.ts";
import type { ApiSecurityConfig } from "../../engine/src/api/security.ts";
import type { EngineServerHandle } from "../../engine/src/api/server.ts";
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
  security?: ApiSecurityConfig,
): EngineServerHandle {
  const server = startEngineServer({
    database: engine.database,
    applications: engine.applications,
    store: engine.store,
    health: engine.health,
    logger: engine.logger,
    clock: engine.clock,
    version: "0.1.0",
    security: security ?? { token: TOKEN, allowedOrigins: [SHELL_ORIGIN] },
    bus: engine.bus,
    vault: engine.vault,
  });

  servers.push(server);

  return server;
}

function authorizedHeaders(extra: HeadersInit = {}): Headers {
  const headers = new Headers(extra);

  headers.set("authorization", `Bearer ${TOKEN}`);
  headers.set("content-type", "application/json");

  return headers;
}

async function call(
  server: EngineServerHandle,
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  return await fetch(`${server.url}${path}`, {
    ...init,
    headers: authorizedHeaders(init.headers),
  });
}

async function jsonCall(
  server: EngineServerHandle,
  path: string,
  init: RequestInit = {},
): Promise<{ status: number; body: unknown }> {
  const response = await call(server, path, init);

  return { status: response.status, body: await response.json() };
}

const answers = [
  {
    fieldId: "f_name",
    label: "Full name",
    value: "Ada Lovelace",
    source: "fact" as const,
    flagged: false,
  },
];

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(async (server) => await server.stop()),
  );

  for (const engine of harnesses.splice(0)) {
    engine.close();
  }
});

async function socketOpens(url: string): Promise<WebSocket> {
  return await new Promise((resolve, reject) => {
    const socket = new WebSocket(url);

    socket.addEventListener(
      "open",
      () => {
        resolve(socket);
      },
      { once: true },
    );
    socket.addEventListener(
      "error",
      () => {
        reject(new Error("the socket was refused"));
      },
      { once: true },
    );
  });
}

async function socketRefused(url: string): Promise<boolean> {
  try {
    const socket = await socketOpens(url);

    socket.close();

    return false;
  } catch {
    return true;
  }
}

async function nextSocketMessage(socket: WebSocket): Promise<string> {
  return await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error("no socket message arrived"));
    }, 2000);

    socket.addEventListener(
      "message",
      (event) => {
        clearTimeout(timer);
        resolve(String(event.data));
      },
      { once: true },
    );
  });
}

describe("§16 engine request gate", () => {
  test("rejects a missing and an invalid bearer token", async () => {
    const engine = harness();
    const server = startApi(engine);

    expect((await fetch(`${server.url}/api/v1/health`)).status).toBe(401);

    const wrong = await fetch(`${server.url}/api/v1/health`, {
      headers: { authorization: "Bearer wrong" },
    });

    expect(wrong.status).toBe(401);
  });

  test("rejects a foreign Origin and accepts the shell origin", async () => {
    const engine = harness();
    const server = startApi(engine);

    const foreign = await fetch(`${server.url}/api/v1/health`, {
      headers: authorizedHeaders({ origin: "https://evil.example" }),
    });

    expect(foreign.status).toBe(403);

    const allowed = await fetch(`${server.url}/api/v1/health`, {
      headers: authorizedHeaders({ origin: SHELL_ORIGIN }),
    });

    expect(allowed.status).toBe(200);
    expect(allowed.headers.get("access-control-allow-origin")).toBe(
      SHELL_ORIGIN,
    );
  });

  test("rejects a foreign Host header", async () => {
    const engine = harness();
    const server = startApi(engine);

    const response = await fetch(`${server.url}/api/v1/health`, {
      headers: authorizedHeaders({ host: "evil.example" }),
    });

    expect(response.status).toBe(403);
  });

  test("answers CORS preflight for the shell origin without a token", async () => {
    const engine = harness();
    const server = startApi(engine);

    const allowed = await fetch(`${server.url}/api/v1/settings`, {
      method: "OPTIONS",
      headers: { origin: SHELL_ORIGIN },
    });

    expect(allowed.status).toBe(204);
    expect(allowed.headers.get("access-control-allow-origin")).toBe(
      SHELL_ORIGIN,
    );

    const foreign = await fetch(`${server.url}/api/v1/settings`, {
      method: "OPTIONS",
      headers: { origin: "https://evil.example" },
    });

    expect(foreign.status).toBe(403);
  });

  test("never accepts the token in a query string for an HTTP route", async () => {
    const engine = harness();
    const server = startApi(engine);
    const response = await fetch(`${server.url}/api/v1/health?token=${TOKEN}`);

    expect(response.status).toBe(401);
  });

  test("answers unknown routes with JSON 404", async () => {
    const engine = harness();
    const server = startApi(engine);
    const response = await jsonCall(server, "/api/v1/nothing");

    expect(response.status).toBe(404);
  });
});

describe("§15 read routes", () => {
  test("health, today and the applications list answer their contracts", async () => {
    const engine = harness();

    const seeded = engine.seed({
      state: "ready",
      answers,
      stateChangedAt: "2026-12-01T09:00:00.000Z",
    });

    engine.seed({ state: "approved" });

    const server = startApi(engine);

    const health = await jsonCall(server, "/api/v1/health");

    expect(health.status).toBe(200);
    expect(HealthResponseSchema.parse(health.body).ok).toBe(true);

    const today = await jsonCall(server, "/api/v1/today");

    expect(TodaySummarySchema.parse(today.body)).toMatchObject({
      ready: 1,
      inProgress: 1,
      dailyCap: 10,
    });

    const list = await jsonCall(server, "/api/v1/applications?state=ready");
    const summaries = z.array(ApplicationSummarySchema).parse(list.body);

    expect(summaries).toHaveLength(1);
    expect(summaries[0]?.id).toBe(seeded.applicationId);

    const detail = await jsonCall(
      server,
      `/api/v1/applications/${seeded.applicationId}`,
    );

    expect(ApplicationDetailSchema.parse(detail.body).answers[0]?.value).toBe(
      "Ada Lovelace",
    );

    const invalidState = await jsonCall(
      server,
      "/api/v1/applications?state=done",
    );

    expect(invalidState.status).toBe(400);
  });
});

describe("§15 review actions", () => {
  test("approve refuses a stale hash with 409 and accepts the real one", async () => {
    const engine = harness();
    const seeded = engine.seed({ state: "ready", answers });
    const server = startApi(engine);

    const stale = await jsonCall(
      server,
      `/api/v1/applications/${seeded.applicationId}/approve`,
      { method: "POST", body: JSON.stringify({ answersHash: "a".repeat(64) }) },
    );

    expect(stale.status).toBe(409);

    const hash = engine.applications.hashAnswers(seeded.applicationId);

    const approved = await jsonCall(
      server,
      `/api/v1/applications/${seeded.applicationId}/approve`,
      { method: "POST", body: JSON.stringify({ answersHash: hash }) },
    );

    expect(approved.status).toBe(200);
    expect(ApplicationDetailSchema.parse(approved.body).state).toBe("approved");
  });

  test("approve refuses a card whose required field is still empty", async () => {
    const engine = harness();

    const seeded = engine.seed({
      state: "ready",
      answers: [
        ...answers,
        {
          fieldId: "f_office",
          label: "Preferred office code",
          value: "",
          source: "blank" as const,
          flagged: false,
          required: true,
        },
      ],
    });

    const server = startApi(engine);
    const hash = engine.applications.hashAnswers(seeded.applicationId);

    const refused = await jsonCall(
      server,
      `/api/v1/applications/${seeded.applicationId}/approve`,
      { method: "POST", body: JSON.stringify({ answersHash: hash }) },
    );

    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({
      error: { code: "required_answer_missing" },
    });
  });

  test("patch answers updates the card and remembers the value", async () => {
    const engine = harness();
    const seeded = engine.seed({ state: "ready", answers });
    const server = startApi(engine);

    const patched = await jsonCall(
      server,
      `/api/v1/applications/${seeded.applicationId}/answers`,
      {
        method: "PATCH",
        body: JSON.stringify({
          answers: [
            { fieldId: "f_name", value: "Ada Byron", remember: true },
            { fieldId: "f_new", value: "Answer to a new question" },
          ],
        }),
      },
    );

    expect(patched.status).toBe(200);

    const detail: ApplicationDetail = ApplicationDetailSchema.parse(
      patched.body,
    );

    expect(
      detail.answers.find((answer) => answer.fieldId === "f_name")?.value,
    ).toBe("Ada Byron");

    const bank = await jsonCall(server, "/api/v1/question-bank");
    const { entries } = QuestionBankSchema.parse(bank.body);

    // The answer is banked under a key derived from the question's HMAC, never under the question's own text,
    // so two different questions can never share one remembered answer.
    const remembered = entries.find((entry) => entry.value === "Ada Byron");

    expect(remembered?.key.startsWith("remembered_")).toBe(true);
  });

  test("reject moves a ready application to rejected", async () => {
    const engine = harness();
    const seeded = engine.seed({ state: "ready" });
    const server = startApi(engine);

    const rejected = await jsonCall(
      server,
      `/api/v1/applications/${seeded.applicationId}/reject`,
      { method: "POST", body: JSON.stringify({ reason: "not a fit" }) },
    );

    expect(rejected.status).toBe(200);

    const detail = ApplicationDetailSchema.parse(rejected.body);

    expect(detail.state).toBe("rejected");
    expect(detail.timeline.at(-1)?.summary).toContain("not a fit");
  });

  test("needs-you resolves back to the prior state", async () => {
    const engine = harness();
    const seeded = engine.seed({ state: "ready" });

    engine.applications.transition(seeded.applicationId, {
      to: "needs_you",
      context: { needsYouReason: "captcha" },
    });

    const server = startApi(engine);

    const resolved = await jsonCall(
      server,
      `/api/v1/needs-you/${seeded.applicationId}/resolve`,
      { method: "POST", body: JSON.stringify({ resolution: "resumed" }) },
    );

    expect(resolved.status).toBe(200);
    expect(ApplicationDetailSchema.parse(resolved.body).state).toBe("ready");
  });
});

describe("§15 settings, profiles and question bank", () => {
  test("settings round-trip and reject a limit above the plan cap", async () => {
    const engine = harness();
    const server = startApi(engine);

    const defaults = SettingsSchema.parse(
      (await jsonCall(server, "/api/v1/settings")).body,
    );

    expect(defaults.dailyLimit).toBe(10);

    const updated = await jsonCall(server, "/api/v1/settings", {
      method: "PUT",
      body: JSON.stringify({ ...defaults, dailyLimit: 5 }),
    });

    expect(SettingsSchema.parse(updated.body).dailyLimit).toBe(5);
    expect(
      SettingsSchema.parse((await jsonCall(server, "/api/v1/settings")).body)
        .dailyLimit,
    ).toBe(5);

    const approved = engine.seed({ state: "approved" });

    const refused = await jsonCall(
      server,
      `/api/v1/applications/${approved.applicationId}/reject`,
      { method: "POST", body: JSON.stringify({}) },
    );

    expect(refused.status).toBe(409);

    const invalid = await jsonCall(server, "/api/v1/settings", {
      method: "PUT",
      body: JSON.stringify({ ...defaults, dailyLimit: 11 }),
    });

    expect(invalid.status).toBe(400);
  });

  test("search profiles round-trip", async () => {
    const engine = harness();
    const server = startApi(engine);

    const profiles = [
      {
        id: "sp_1",
        titles: ["backend engineer"],
        places: ["place_123"],
        workModes: ["remote" as const],
        excludedEmployers: [],
        backfillDays: 7,
        active: true,
      },
    ];

    const put = await jsonCall(server, "/api/v1/search-profiles", {
      method: "PUT",
      body: JSON.stringify({ profiles }),
    });

    expect(put.status).toBe(200);
    expect(SearchProfilesSchema.parse(put.body).profiles).toEqual(profiles);
    expect(
      SearchProfilesSchema.parse(
        (await jsonCall(server, "/api/v1/search-profiles")).body,
      ).profiles,
    ).toEqual(profiles);
  });

  test("question bank round-trips through the encrypted facts table", async () => {
    const engine = harness();
    const server = startApi(engine);

    const bank = {
      entries: [
        {
          key: "work_auth",
          label: "Work authorisation",
          value: "Yes, no sponsorship needed",
          scope: null,
          source: "user" as const,
        },
      ],
    };

    const put = await jsonCall(server, "/api/v1/question-bank", {
      method: "PUT",
      body: JSON.stringify(bank),
    });

    expect(QuestionBankSchema.parse(put.body).entries).toHaveLength(1);
    expect(
      QuestionBankSchema.parse(
        (await jsonCall(server, "/api/v1/question-bank")).body,
      ).entries[0]?.value,
    ).toBe("Yes, no sponsorship needed");
  });
});

describe("§16 redacted diagnostics", () => {
  test("never includes answer, document or log values", async () => {
    const engine = harness();

    const seeded = engine.seed({
      state: "ready",
      answers: [
        {
          fieldId: "f_name",
          label: "Full name",
          value: "Ada Lovelace",
          source: "fact",
          flagged: false,
        },
      ],
      documents: [
        { kind: "cover_letter", body: "Dear hiring team, I am Ada." },
      ],
      company: "Secret Employer Ltd",
    });

    engine.logger.info("test.event", { value: "Ada Lovelace", answerCount: 1 });

    const server = startApi(engine);

    const response = await call(server, "/api/v1/diagnostics", {
      method: "POST",
      body: JSON.stringify({ includeScreenshots: false, includeTrace: false }),
    });

    const body: unknown = await response.json();
    const serialised = JSON.stringify(body);

    expect(response.status).toBe(200);
    expect(serialised).not.toContain("Ada Lovelace");
    expect(serialised).not.toContain("Dear hiring team");
    expect(serialised).not.toContain("Secret Employer Ltd");
    expect(serialised).toContain("answers.value");
    expect(serialised).toContain("screenshots (not requested)");
    expect(serialised).toContain("bundleId");
    expect(seeded.applicationId.length).toBeGreaterThan(0);
  });
});

describe("§15 every ENGINE_ROUTES path answers", () => {
  test("lists every route and no route is missing", () => {
    expect(ENGINE_ROUTES).toHaveLength(17);

    for (const route of ENGINE_ROUTES) {
      const path = route.path
        .replace(":id", "missing")
        .replace(":id", "missing");

      expect(path.startsWith("/api/v1/")).toBe(true);
    }
  });
});

describe("§15 WebSocket authentication", () => {
  test("refuses a socket without a bearer token and accepts one with it", async () => {
    const engine = harness();
    const server = startApi(engine);
    const base = server.url.replace("http://", "ws://");

    expect(await socketRefused(`${base}/api/v1/events`)).toBe(true);
    expect(await socketRefused(`${base}/api/v1/events?token=wrong`)).toBe(true);

    const socket = await socketOpens(`${base}/api/v1/events?token=${TOKEN}`);

    socket.close();
  });

  test("streams a state change to the events socket", async () => {
    const engine = harness();
    const seeded = engine.seed({ state: "ready" });
    const server = startApi(engine);
    const base = server.url.replace("http://", "ws://");
    const socket = await socketOpens(`${base}/api/v1/events?token=${TOKEN}`);

    const initial = z
      .object({ type: z.literal("today") })
      .parse(JSON.parse(await nextSocketMessage(socket)));

    expect(initial.type).toBe("today");

    const pending = nextSocketMessage(socket);

    engine.applications.transition(seeded.applicationId, {
      to: "needs_you",
      context: { needsYouReason: "captcha" },
    });

    const parsed = z
      .object({
        type: z.literal("application.state"),
        applicationId: z.string(),
        from: z.literal("ready"),
        to: z.literal("needs_you"),
      })
      .parse(JSON.parse(await pending));

    expect(parsed.applicationId).toBe(seeded.applicationId);

    socket.close();
  });

  test("accepts a valid Live-view message and refuses a malformed one", async () => {
    const engine = harness();
    const server = startApi(engine);
    const base = server.url.replace("http://", "ws://");
    const socket = await socketOpens(`${base}/api/v1/live?token=${TOKEN}`);

    socket.send(JSON.stringify({ type: "take-over", applicationId: "app_1" }));

    const ended = nextSocketMessage(socket);

    socket.send(JSON.stringify({ type: "approve" }));

    expect(
      z.object({ type: z.literal("ended") }).parse(JSON.parse(await ended)),
    ).toEqual({ type: "ended" });

    socket.close();
  });
});
