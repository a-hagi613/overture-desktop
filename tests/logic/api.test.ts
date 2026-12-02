import { describe, expect, test } from "bun:test";

import {
  ApplicationAnswerSchema,
  ApplicationDetailSchema,
  ApplicationStateSchema,
  ApproveRequestSchema,
  DiagnosticsRequestSchema,
  DiagnosticsResponseSchema,
  ENGINE_ROUTES,
  EventStreamMessageSchema,
  FactsUpdateRequestSchema,
  HealthDetailSchema,
  HealthResponseSchema,
  isPhoneRequestAllowed,
  LiveClientMessageSchema,
  MatchCountRequestSchema,
  MatchCountResponseSchema,
  MatchPreviewResponseSchema,
  NeedsYouResolveRequestSchema,
  NeedsYouReasonSchema,
  AUTH_ENGINE_ROUTES,
  BILLING_ENGINE_ROUTES,
  DASHBOARD_ENGINE_ROUTES,
  DashboardResponseSchema,
  MatchesResponseSchema,
  MatchesQuerySchema,
  ONBOARDING_ENGINE_ROUTES,
  OnboardingProgressSchema,
  OnboardingStartResponseSchema,
  PHONE_ALLOWED_REQUESTS,
  PhoneApplicationAnswerSchema,
  PhoneApplicationDetailSchema,
  PlaceSchema,
  PlacesResponseSchema,
  RecoveryExportRequestSchema,
  RecoveryExportResponseSchema,
  RecoveryImportRequestSchema,
  RecoveryStatusSchema,
  redactApplicationForPhone,
  ResumeReviewSchema,
  RoleCategorySchema,
  RolesResponseSchema,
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
      {
        fieldId: "f_name",
        label: "Full name",
        source: "fact",
        flagged: false,
        required: false,
      },
      {
        fieldId: "f_hear",
        label: "How did you hear about us",
        source: "guess",
        flagged: true,
        required: false,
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
    expect(routes).toContain("GET /v1/billing");
    expect(routes).toContain("POST /v1/billing/checkout");
    expect(routes).toContain("POST /v1/billing/portal");
    expect(routes).toContain("POST /v1/billing/webhook");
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
        authKey: "a".repeat(43),
      }).success,
    ).toBe(true);
    expect(
      PairFinishRequestSchema.safeParse({
        relayId: "relay_1",
        phonePublicKey: "key",
        authKey: "a".repeat(20),
      }).success,
    ).toBe(false);
  });
});

const healthBase = {
  ok: true,
  version: "0.1.0",
  uptimeSeconds: 12,
  database: "ok" as const,
  browser: "closed" as const,
  lastFreehirePollAt: null,
};

describe("§17 health detail and diagnostics bundle", () => {
  test("keeps the health body backwards compatible and parses the §17 detail", () => {
    expect(HealthResponseSchema.parse(healthBase).detail).toBeUndefined();

    const detail = {
      jobsFound: 42,
      jobsDropped: 3,
      dropsByReason: { duplicate: 2, unsupported_ats: 1 },
      queuesByState: { ready: 4, approved: 1 },
      atsRates: {
        greenhouse: { submitted: 5, confirmed: 2, captchas: 1 },
      },
      aiSpendMicros: 12_000,
      engineMemoryMb: 88.5,
      browserMemoryMb: 210,
      serverReachable: true,
    };

    expect(
      HealthDetailSchema.parse(detail).atsRates.greenhouse?.confirmed,
    ).toBe(2);
    expect(
      HealthResponseSchema.parse({ ...healthBase, detail }).detail?.jobsFound,
    ).toBe(42);
    expect(
      HealthResponseSchema.safeParse({
        ...healthBase,
        detail: { ...detail, jobsFound: -1 },
      }).success,
    ).toBe(false);
    expect(
      HealthResponseSchema.safeParse({
        ...healthBase,
        detail: { ...detail, dropsByReason: { because: 1 } },
      }).success,
    ).toBe(false);
  });

  test("parses a diagnostics bundle with the engine's shape", () => {
    const bundle = {
      bundleId: "diag_1",
      createdAt: "2026-12-01T09:00:00.000Z",
      engine: {
        version: "0.1.0",
        timeZone: "Europe/Berlin",
        health: {
          jobsFound: 42,
          jobsDropped: 3,
          dropsByReason: { duplicate: 3 },
          captchasByAts: { greenhouse: 1 },
          startedAt: "2026-12-01T08:00:00.000Z",
          lastFreehirePollAt: null,
        },
        browser: "closed",
      },
      settings: {
        dailyLimitEnabled: true,
        dailyLimit: 5,
        keepAwake: true,
        timeZone: "Europe/Berlin",
      },
      applications: [
        {
          id: "app_1",
          state: "ready",
          ats: "greenhouse",
          company: "company_1",
          title: "role_1",
          place: null,
          score: 87,
          answers: [
            {
              fieldId: "f_name",
              label: "Full name",
              source: "fact",
              flagged: false,
            },
          ],
          documents: [{ kind: "cover_letter" }],
          timeline: [
            {
              at: "2026-12-01T09:00:00.000Z",
              kind: "state",
              summary: "discovered -> prepping",
            },
          ],
        },
      ],
      removed: ["answers.value (typed into applications)"],
      pseudonyms: [],
      attachments: [{ kind: "screenshot", bytes: 2048, included: true }],
      logSample: [
        {
          at: "2026-12-01T09:00:00.000Z",
          level: "info",
          event: "poll",
        },
      ],
    };

    const parsed = DiagnosticsResponseSchema.parse(bundle);

    expect(parsed.bundleId).toBe("diag_1");
    expect(parsed.applications[0]?.answers[0]?.fieldId).toBe("f_name");
    expect(
      DiagnosticsResponseSchema.safeParse({
        ...bundle,
        applications: "not a list",
      }).success,
    ).toBe(false);
  });
});

describe("§11.1 desktop sign-in contracts", () => {
  test("declares the engine's sign-in, sign-out and account proxy routes", () => {
    expect(
      AUTH_ENGINE_ROUTES.map((route) => `${route.method} ${route.path}`),
    ).toEqual([
      "POST /api/v1/auth/sign-in",
      "POST /api/v1/auth/sign-out",
      "GET /api/v1/me",
    ]);
  });

  test("declares the engine's billing proxy routes", () => {
    expect(
      BILLING_ENGINE_ROUTES.map((route) => `${route.method} ${route.path}`),
    ).toEqual([
      "GET /api/v1/billing",
      "POST /api/v1/billing/checkout",
      "POST /api/v1/billing/portal",
    ]);
  });
});

describe("§9 Home and Matches contracts", () => {
  test("declares the dashboard and Matches routes without touching the 17 spec routes", () => {
    expect(
      DASHBOARD_ENGINE_ROUTES.map((route) => `${route.method} ${route.path}`),
    ).toEqual(["GET /api/v1/dashboard", "GET /api/v1/matches"]);
    expect(ENGINE_ROUTES).toHaveLength(17);
  });

  test("defaults the Matches query to the highest score first, 25 a screen", () => {
    expect(MatchesQuerySchema.parse({})).toEqual({ limit: 25, sort: "score" });
    expect(MatchesQuerySchema.safeParse({ limit: 101 }).success).toBe(false);
  });

  test("parses a dashboard body and a Matches screen", () => {
    const zero = { confirmed: 0, day: "2026-12-03", sent: 0 };

    expect(
      DashboardResponseSchema.safeParse({
        now: "2026-12-03T18:00:00.000Z",
        ranges: {
          "7D": { days: 7, points: [zero] },
          "30D": { days: 30, points: [zero] },
          "90D": { days: 90, points: [zero] },
        },
        sending: { pauseReason: null, running: true },
        setup: { missing: [], readyToSend: true },
        timeZone: "UTC",
        today: {
          confirmed: 0,
          dailyCap: 10,
          inProgress: 0,
          needsYou: 0,
          ready: 0,
          remaining: 10,
          sent: 0,
        },
      }).success,
    ).toBe(true);

    expect(
      MatchesResponseSchema.safeParse({
        items: [],
        nextCursor: null,
        sort: "score",
        total: 0,
      }).success,
    ).toBe(true);
  });
});

describe("§15 onboarding and recovery contracts", () => {
  test("lists the onboarding routes without touching the 17 spec routes", () => {
    expect(
      ONBOARDING_ENGINE_ROUTES.map((route) => `${route.method} ${route.path}`),
    ).toEqual([
      "GET /api/v1/onboarding",
      "POST /api/v1/onboarding/signed-in",
      "POST /api/v1/onboarding/plan",
      "POST /api/v1/onboarding/start",
      "GET /api/v1/facts",
      "PUT /api/v1/facts",
      "POST /api/v1/resume",
      "GET /api/v1/places",
      "GET /api/v1/roles",
      "POST /api/v1/matches/count",
      "GET /api/v1/matches/preview",
      "GET /api/v1/recovery/status",
      "POST /api/v1/recovery/export",
      "POST /api/v1/recovery/import",
    ]);
    expect(ENGINE_ROUTES).toHaveLength(17);
  });

  test("parses onboarding progress, facts and the resume review", () => {
    expect(
      OnboardingProgressSchema.parse({
        signedIn: true,
        resumeUploaded: false,
        gapsDone: false,
        preferencesSaved: false,
        planChosen: false,
        started: false,
      }).signedIn,
    ).toBe(true);

    const update = FactsUpdateRequestSchema.parse({
      facts: { legal_name: "Ada Lovelace", current_city: "Berlin" },
      source: "resume",
    });

    expect(update.facts.legal_name).toBe("Ada Lovelace");
    expect(
      FactsUpdateRequestSchema.safeParse({ facts: { not_a_fact: "x" } })
        .success,
    ).toBe(false);
    expect(
      FactsUpdateRequestSchema.parse({ facts: {} }).source,
    ).toBeUndefined();

    const review = ResumeReviewSchema.parse({
      facts: { email: "ada@example.test" },
      lines: ["Ada Lovelace", "Platform Engineer"],
      filename: "ada.pdf",
    });

    expect(review.lines).toHaveLength(2);
    expect(
      ResumeReviewSchema.safeParse({ facts: {}, lines: [""] }).success,
    ).toBe(false);
  });

  test("parses places, roles and the live match count", () => {
    expect(
      PlaceSchema.parse({ id: "place_1", name: "Berlin", kind: "city" }).kind,
    ).toBe("city");
    expect(
      PlacesResponseSchema.parse({
        places: [{ id: "place_1", name: "Germany", kind: "country" }],
      }).places,
    ).toHaveLength(1);
    expect(
      PlacesResponseSchema.safeParse({
        places: [{ id: "place_1", name: "Berlin", kind: "continent" }],
      }).success,
    ).toBe(false);

    expect(
      RoleCategorySchema.parse({ id: "software-it", name: "Software & IT" }).id,
    ).toBe("software-it");
    expect(
      RolesResponseSchema.parse({
        categories: [{ id: "software-it", name: "Software & IT" }],
      }).categories,
    ).toHaveLength(1);

    const profile = SearchProfileSchema.parse({
      id: "sp_1",
      titles: ["backend engineer"],
      places: ["place_1"],
      workModes: ["remote"],
      excludedEmployers: [],
      backfillDays: 7,
      active: true,
    });

    expect(MatchCountResponseSchema.parse({ count: 12 }).count).toBe(12);
    expect(MatchCountRequestSchema.parse({ profile }).profile.id).toBe("sp_1");
    expect(MatchCountResponseSchema.safeParse({ count: -1 }).success).toBe(
      false,
    );

    expect(OnboardingStartResponseSchema.parse({ ok: true }).ok).toBe(true);
    expect(OnboardingStartResponseSchema.safeParse({ ok: false }).success).toBe(
      false,
    );

    expect(
      MatchPreviewResponseSchema.parse({
        matches: [
          {
            id: "job_1",
            title: "Platform Engineer",
            company: "Example Labs",
            place: null,
            score: 87,
          },
        ],
      }).matches,
    ).toHaveLength(1);
  });

  test("parses the recovery status, export and import contracts", () => {
    expect(RecoveryStatusSchema.parse({ keyPresent: true }).keyPresent).toBe(
      true,
    );

    const passphrase = "correct horse battery staple";

    expect(RecoveryExportRequestSchema.safeParse({ passphrase }).success).toBe(
      true,
    );
    expect(
      RecoveryExportRequestSchema.safeParse({ passphrase: "short" }).success,
    ).toBe(false);

    expect(
      RecoveryExportResponseSchema.parse({
        path: "/home/ada/Overture-recovery.overture-recovery",
      }).path,
    ).toContain("Overture-recovery");

    expect(
      RecoveryImportRequestSchema.safeParse({
        file: "YmFzZTY0",
        passphrase,
      }).success,
    ).toBe(true);
    expect(
      RecoveryImportRequestSchema.safeParse({ file: "", passphrase }).success,
    ).toBe(false);
  });
});

describe("§6 application answers carry the required flag", () => {
  test("defaults an omitted required to absent and accepts an explicit one", () => {
    const omitted = ApplicationAnswerSchema.parse({
      fieldId: "f_name",
      label: "Full name",
      value: "Ada Lovelace",
      source: "fact",
      flagged: false,
    });

    expect(omitted.required).toBeUndefined();

    const explicit = ApplicationAnswerSchema.parse({
      fieldId: "f_name",
      label: "Full name",
      value: "Ada Lovelace",
      source: "fact",
      flagged: false,
      required: true,
    });

    expect(explicit.required).toBe(true);

    const phone = PhoneApplicationAnswerSchema.parse({
      fieldId: "f_name",
      label: "Full name",
      source: "fact",
      flagged: false,
      required: true,
    });

    expect(phone.required).toBe(true);
    expect("value" in phone).toBe(false);
  });
});
