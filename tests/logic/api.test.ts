import { describe, expect, test } from "bun:test";

import {
  ApplicationDetailSchema,
  ApplicationStateSchema,
  ApproveRequestSchema,
  DiagnosticsRequestSchema,
  ENGINE_ROUTES,
  EventStreamMessageSchema,
  HealthResponseSchema,
  isPhoneRequestAllowed,
  LiveClientMessageSchema,
  NeedsYouResolveRequestSchema,
  NeedsYouReasonSchema,
  PHONE_ALLOWED_REQUESTS,
  PhoneApplicationDetailSchema,
  redactApplicationForPhone,
  SearchProfileSchema,
  SettingsSchema,
  TodaySummarySchema,
} from "@overture/shared/api";
import type { ApplicationDetail } from "@overture/shared/api";
import {
  AiMessagesRequestSchema,
  DesktopSignInQuerySchema,
  DesktopTokenRequestSchema,
  MeResponseSchema,
  PairFinishRequestSchema,
  PushRequestSchema,
  QuotaClaimRequestSchema,
  QuotaRefusalSchema,
  SERVER_ROUTES,
  SERVER_STATIC_PATHS,
} from "@overture/shared/server-api";

const application: ApplicationDetail = {
  id: "app_1",
  jobId: "job_1",
  company: "Example Labs",
  title: "Platform Engineer",
  place: "Remote",
  ats: "greenhouse",
  state: "ready",
  score: 87,
  needsYouReason: null,
  stateChangedAt: "2026-12-01T09:00:00Z",
  submittedAt: null,
  applyUrl: "https://boards.example.test/jobs/1",
  approvedHash: "e".repeat(64),
  answers: [
    {
      fieldId: "f_name",
      label: "Full name",
      value: "Ada Lovelace",
      source: "fact",
      flagged: false,
    },
    {
      fieldId: "f_hear",
      label: "How did you hear about us",
      value: "Job board",
      source: "guess",
      flagged: true,
    },
  ],
  documents: [{ kind: "cover_letter", body: "Dear hiring team, ..." }],
  timeline: [
    {
      id: "ev_1",
      at: "2026-12-01T09:00:00Z",
      kind: "state",
      summary: "discovered -> prepping",
    },
  ],
};

describe("§15 engine routes", () => {
  test("lists every route in the spec", () => {
    const routes = ENGINE_ROUTES.map(
      (route) => `${route.method} ${route.path}`,
    );

    expect(routes).toEqual([
      "GET /api/v1/health",
      "GET /api/v1/today",
      "GET /api/v1/applications",
      "GET /api/v1/applications/:id",
      "POST /api/v1/applications/:id/approve",
      "POST /api/v1/applications/:id/reject",
      "PATCH /api/v1/applications/:id/answers",
      "POST /api/v1/needs-you/:id/resolve",
      "GET /api/v1/search-profiles",
      "PUT /api/v1/search-profiles",
      "GET /api/v1/settings",
      "PUT /api/v1/settings",
      "GET /api/v1/question-bank",
      "PUT /api/v1/question-bank",
      "POST /api/v1/diagnostics",
      "WS /api/v1/live",
      "WS /api/v1/events",
    ]);
  });

  test("parses the request and response contracts", () => {
    expect(ApproveRequestSchema.parse({ answersHash: "a".repeat(64) })).toEqual(
      {
        answersHash: "a".repeat(64),
      },
    );
    expect(ApproveRequestSchema.safeParse({ answersHash: "" }).success).toBe(
      false,
    );
    expect(ApproveRequestSchema.safeParse({}).success).toBe(false);

    expect(
      NeedsYouResolveRequestSchema.parse({ resolution: "resumed" }).resolution,
    ).toBe("resumed");
    expect(
      NeedsYouResolveRequestSchema.safeParse({ resolution: "later" }).success,
    ).toBe(false);

    expect(
      TodaySummarySchema.parse({
        ready: 3,
        needsYou: 1,
        inProgress: 0,
        submittedToday: 2,
        confirmedToday: 1,
        usedToday: 2,
        dailyCap: 10,
      }),
    ).toBeTruthy();

    expect(
      HealthResponseSchema.parse({
        ok: true,
        version: "0.1.0",
        uptimeSeconds: 12,
        database: "ok",
        browser: "closed",
        lastFreehirePollAt: null,
      }).ok,
    ).toBe(true);

    expect(DiagnosticsRequestSchema.safeParse({}).success).toBe(false);

    expect(
      TodaySummarySchema.safeParse({
        ready: -1,
        needsYou: 1,
        inProgress: 0,
        submittedToday: 2,
        confirmedToday: 1,
        usedToday: 2,
        dailyCap: 10,
      }).success,
    ).toBe(false);

    expect(
      SettingsSchema.parse({
        dailyLimitEnabled: true,
        dailyLimit: 5,
        guessWhitelist: {
          howDidYouHear: true,
          preferredName: true,
          age18Plus: true,
        },
        keepAwake: true,
        timeZone: "Europe/Berlin",
      }).dailyLimit,
    ).toBe(5);
    expect(
      SettingsSchema.safeParse({
        dailyLimitEnabled: true,
        dailyLimit: 11,
        guessWhitelist: {
          howDidYouHear: true,
          preferredName: true,
          age18Plus: true,
        },
        keepAwake: true,
        timeZone: "Europe/Berlin",
      }).success,
    ).toBe(false);

    expect(
      SearchProfileSchema.safeParse({
        id: "sp_1",
        titles: ["backend engineer"],
        places: ["place_123"],
        workModes: ["remote"],
        excludedEmployers: [],
        backfillDays: 7,
        active: true,
      }).success,
    ).toBe(true);
  });

  test("rejects an unknown state and needs_you reason", () => {
    expect(ApplicationStateSchema.safeParse("approved").success).toBe(true);
    expect(ApplicationStateSchema.safeParse("done").success).toBe(false);
    expect(NeedsYouReasonSchema.safeParse("captcha").success).toBe(true);
    expect(NeedsYouReasonSchema.safeParse("paused").success).toBe(false);
  });

  test("parses the WebSocket messages", () => {
    expect(
      LiveClientMessageSchema.safeParse({
        type: "take-over",
        applicationId: "app_1",
      }).success,
    ).toBe(true);
    expect(
      LiveClientMessageSchema.safeParse({
        type: "input",
        event: { type: "pointer", action: "click", x: 10, y: 20 },
      }).success,
    ).toBe(true);
    expect(
      LiveClientMessageSchema.safeParse({
        type: "input",
        event: { type: "key", action: "press", key: "Tab" },
      }).success,
    ).toBe(true);
    expect(
      LiveClientMessageSchema.safeParse({
        type: "input",
        event: { type: "paste" },
      }).success,
    ).toBe(false);
    expect(LiveClientMessageSchema.safeParse({ type: "approve" }).success).toBe(
      false,
    );

    expect(
      EventStreamMessageSchema.safeParse({
        type: "application.state",
        applicationId: "app_1",
        from: "ready",
        to: "approved",
        at: "2026-12-01T09:00:00Z",
      }).success,
    ).toBe(true);
  });
});

describe("§15 phone allow-list and redaction", () => {
  test("allows only the four read-only requests", () => {
    expect(PHONE_ALLOWED_REQUESTS).toEqual([
      "GET /api/v1/health",
      "GET /api/v1/today",
      "GET /api/v1/applications",
      "GET /api/v1/applications/:id",
    ]);
    expect(isPhoneRequestAllowed("GET", "/api/v1/today")).toBe(true);
    expect(isPhoneRequestAllowed("GET", "/api/v1/applications/app_1")).toBe(
      true,
    );
    expect(
      isPhoneRequestAllowed("GET", "/api/v1/applications?state=ready"),
    ).toBe(true);
    expect(
      isPhoneRequestAllowed("GET", "/api/v1/applications/app_1/answers"),
    ).toBe(false);
    expect(
      isPhoneRequestAllowed("POST", "/api/v1/applications/app_1/approve"),
    ).toBe(false);
    expect(isPhoneRequestAllowed("GET", "/api/v1/settings")).toBe(false);
  });

  test("strips every answer value and document body", () => {
    const phone = redactApplicationForPhone(application);

    expect(PhoneApplicationDetailSchema.safeParse(phone).success).toBe(true);
    expect(phone.answers).toEqual([
      { fieldId: "f_name", label: "Full name", source: "fact", flagged: false },
      {
        fieldId: "f_hear",
        label: "How did you hear about us",
        source: "guess",
        flagged: true,
      },
    ]);
    expect(phone.documents).toEqual([{ kind: "cover_letter" }]);

    const serialised = JSON.stringify(phone);

    expect(serialised).not.toContain("Ada Lovelace");
    expect(serialised).not.toContain("Job board");
    expect(serialised).not.toContain("Dear hiring team");
    expect(serialised).not.toContain("approvedHash");
    expect(phone.state).toBe("ready");
    expect(phone.timeline).toHaveLength(1);
  });

  test("keeps the read-only metadata the phone shows", () => {
    const phone = redactApplicationForPhone(application);

    expect(phone.company).toBe("Example Labs");
    expect(phone.title).toBe("Platform Engineer");
    expect(phone.score).toBe(87);
    expect(phone.ats).toBe("greenhouse");
  });

  test("parses a full application only with its contracts", () => {
    expect(ApplicationDetailSchema.safeParse(application).success).toBe(true);
    expect(
      ApplicationDetailSchema.safeParse({
        ...application,
        state: "approved-ish",
      }).success,
    ).toBe(false);
  });
});

describe("§15 server routes and bodies", () => {
  test("lists every server route in the spec", () => {
    const routes = SERVER_ROUTES.map(
      (route) => `${route.method} ${route.path}`,
    );

    expect(routes).toContain("GET /desktop/sign-in");
    expect(routes).toContain("POST /v1/desktop/token");
    expect(routes).toContain("GET /v1/me");
    expect(routes).toContain("POST /v1/quota/claim");
    expect(routes).toContain("POST /v1/quota/release");
    expect(routes).toContain("POST /v1/ai/messages");
    expect(routes).toContain("POST /v1/ai/batches");
    expect(routes).toContain("GET /v1/ai/batches/:id");
    expect(routes).toContain("POST /v1/push");
    expect(routes).toContain("POST /v1/push/subscribe");
    expect(routes).toContain("POST /v1/pair/start");
    expect(routes).toContain("POST /v1/pair/finish");
    expect(routes).toContain("WS /v1/relay");
    expect(routes).toContain("ALL /v1/admin/*");
    expect(routes).toContain("ALL /api/auth/*");
    expect(SERVER_STATIC_PATHS).toEqual(["/", "/download", "/app"]);
  });

  test("parses the sign-in and token flow", () => {
    expect(
      DesktopSignInQuerySchema.parse({
        state: "s".repeat(20),
        challenge: "c".repeat(43),
        port: "49152",
      }).port,
    ).toBe(49_152);
    expect(
      DesktopTokenRequestSchema.safeParse({
        code: "code",
        verifier: "v".repeat(50),
      }).success,
    ).toBe(true);
  });

  test("parses /v1/me, quota, AI, push and pairing bodies", () => {
    expect(
      MeResponseSchema.safeParse({
        user: { id: "user_1", email: "ada@example.test", name: null },
        plan: "week",
        limits: {
          applications: 50,
          periodDays: 7,
          dailyCap: 10,
          dailyLimitEditable: true,
        },
        usedToday: 1,
        usedPeriod: 3,
        aiBudgetLeftMicros: 5e5,
      }).success,
    ).toBe(true);

    expect(
      QuotaClaimRequestSchema.safeParse({ applicationId: "app_1" }).success,
    ).toBe(true);
    expect(QuotaRefusalSchema.safeParse({ reason: "daily_cap" }).success).toBe(
      true,
    );
    expect(QuotaRefusalSchema.safeParse({ reason: "because" }).success).toBe(
      false,
    );

    expect(
      AiMessagesRequestSchema.safeParse({
        purpose: "prep_question",
        model: "claude-haiku-5-5",
        maxTokens: 512,
        messages: [{ role: "user", content: "map this question" }],
      }).success,
    ).toBe(true);

    expect(
      PushRequestSchema.safeParse({ kind: "ready", count: 3 }).success,
    ).toBe(true);
    expect(
      PushRequestSchema.safeParse({
        kind: "ready",
        count: 3,
        company: "Example",
      }).success,
    ).toBe(true);

    expect(
      PairFinishRequestSchema.safeParse({
        relayId: "relay_1",
        phonePublicKey: "key",
        pairingSecret: "s".repeat(20),
        code: "123456",
      }).success,
    ).toBe(true);
    expect(
      PairFinishRequestSchema.safeParse({
        relayId: "relay_1",
        phonePublicKey: "key",
        pairingSecret: "s".repeat(20),
        code: "12345",
      }).success,
    ).toBe(false);
  });
});
