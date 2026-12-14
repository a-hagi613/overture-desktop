/**
 * The engine's HTTP contract (`docs/SPEC.md` §15).
 *
 * Every route in `ENGINE_ROUTES` is implemented here and validated against the `@overture/shared` Zod schema at
 * both ends: the request body is parsed before a handler runs and the response is parsed before it is sent, so
 * the shell and the tests see exactly the contract P0 defined. WebSocket routes are upgraded in `server.ts`.
 */

import { Hono } from "hono";
import type { Context } from "hono";
import { z } from "zod";

import {
  AnswersPatchRequestSchema,
  AccountCreateRequestSchema,
  AccountCreateResponseSchema,
  MailAccountTestResultSchema,
  MailAccountUpdateSchema,
  MailAccountViewSchema,
  ApplicationDetailSchema,
  AuthServerResponseSchema,
  AuthSignInResponseSchema,
  AuthSignOutResponseSchema,
  PairingConfirmRequestSchema,
  PairingStartResponseSchema,
  PairingStatusResponseSchema,
  ApplicationStateSchema,
  ApplicationSummarySchema,
  ApproveRequestSchema,
  DiagnosticsRequestSchema,
  FactsResponseSchema,
  FactsUpdateRequestSchema,
  HealthResponseSchema,
  MatchCountRequestSchema,
  MatchCountResponseSchema,
  MatchPreviewResponseSchema,
  MatchesQuerySchema,
  NeedsYouResolveRequestSchema,
  OnboardingProgressSchema,
  OnboardingStartResponseSchema,
  PlacesResponseSchema,
  QuestionBankSchema,
  RecoveryExportRequestSchema,
  RecoveryExportResponseSchema,
  RecoveryImportRequestSchema,
  RecoveryStatusSchema,
  RejectRequestSchema,
  ResumeReviewSchema,
  RolesResponseSchema,
  SearchProfilesSchema,
  SettingsSchema,
  TodaySummarySchema,
} from "@overture/shared/api";
import type {
  ApplicationDetail,
  Place,
  SearchProfile,
} from "@overture/shared/api";
import {
  BillingCheckoutRequestSchema,
  BillingResponseSchema,
  MeResponseSchema,
} from "@overture/shared/server-api";
import { BillingError } from "../auth/service.ts";
import { ROLE_CATEGORIES } from "@overture/shared/freehire-role-data";
import type { AiClient } from "../ai/client.ts";
import type { SignInService } from "../auth/service.ts";
import type { PairingController } from "../relay/pairing-controller.ts";
import type { MailAccountStore } from "../mail/account.ts";
import type { MailTestResult } from "../mail/connection-test.ts";
import { parseMailHost } from "../mail/host.ts";
import {
  createRateLimiter,
  MAIL_TEST_LIMIT,
  MAIL_TEST_WINDOW_MS,
} from "../mail/rate-limit.ts";
import type { MailboxCredentials } from "../mail/reader.ts";
import { ApplicationError } from "../core/applications.ts";
import { TransitionError } from "@overture/shared/state-machine";
import type { ApplicationService } from "../core/applications.ts";
import type { Clock } from "../core/clock.ts";
import type { EngineStore } from "../core/store.ts";
import type { EngineDatabase } from "../db/open.ts";
import type { Vault } from "../db/crypto.ts";
import { AccountGateError } from "../ats/accounts/consent.ts";
import { AccountFlowError } from "../ats/accounts/flow.ts";
import type { TenantAccountService } from "../ats/accounts/service.ts";
import { buildDiagnosticsBundle } from "../obs/diagnostics.ts";
import type { DiagnosticsDependencies } from "../obs/diagnostics.ts";
import type { HealthService } from "../obs/health.ts";
import type { Logger } from "../obs/logger.ts";
import {
  importRecovery,
  markOnboarding,
  OnboardingError,
  readAndStoreResume,
  readFactEntries,
  readFacts,
  readOnboardingProgress,
  saveFacts,
  writeRecoveryFile,
} from "./onboarding.ts";
import type {
  RecoveryDependencies,
  OnboardingDependencies,
} from "./onboarding.ts";
import {
  authorizeRequest,
  authorizeStaticRequest,
  corsHeaders,
  isOriginAllowed,
} from "./security.ts";
import type { ApiSecurityConfig } from "./security.ts";
import { serveWebDist } from "./static.ts";
import { dashboardOf } from "./dashboard.ts";
import { MatchesQueryError, matchesOf } from "./matches.ts";

/**
 * The mailbox routes answer 503 when a build (a unit test) has not wired the store.
 *
 * @param context The request.
 * @returns The refusal.
 */
function mailUnavailable(context: Context) {
  return context.json(
    errorBody(
      "mail_unavailable",
      "this build does not wire the mailbox routes",
    ),
    503,
  );
}

/** A malformed request body; the route answers 400 instead of a handler crash. */
export class BodyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BodyError";
  }
}

/** Everything the HTTP routes read or write. */
export interface EngineApiDependencies {
  database: EngineDatabase;
  applications: ApplicationService;
  store: EngineStore;
  health: HealthService;
  logger: Logger;
  clock: Clock;
  version: string;
  security: ApiSecurityConfig;
  /** The master-key facade every encrypted fact and resume goes through. */
  vault: Vault;
  /** The built UI folder; null when this build has none (unit tests). */
  webDistDir?: string | null;
  /** The AI client the resume reader calls; null while AI work is unavailable. */
  ai?: AiClient | null;
  /** The sign-in identity the resume reader may fill from. */
  identity?: { name: string; email: string };
  /** FreeHire place search (`§7.0` step 4); omitted in a unit test. */
  places?: (query: string) => Promise<readonly Place[]>;
  /** The live match count for a draft profile (`§7.0` step 4). */
  matchCount?: (profile: SearchProfile) => Promise<number>;
  /** The first matching jobs for the last onboarding step. */
  matchPreview?: () => Promise<readonly MatchPreviewItem[]>;
  /**
   * Starts the first search and prep run when the person presses Start (`§7.0` step 5), and re-runs after a
   * preference save (`§7`). The engine prunes work the old query produced and then forces a poll; a test may omit it.
   */
  beginSearch?: (() => void) | undefined;
  /** The master key and where its recovery file lives (`§14.1`). */
  recovery?: RecoveryDependencies;
  /** Desktop sign-in and the server calls that need the device token (`§11.1`); omitted in a unit test. */
  auth?: SignInService;
  /** The phone pairing the Settings screen drives (`§13`); omitted in a unit test. */
  pairing?: PairingController;
  /** The user's mailbox (`§12`); omitted in a unit test that does not exercise it. */
  mail?: MailApiDependencies | undefined;
  /** Workday/SuccessFactors account creation (`§4.3`); omitted in a build without the flow. */
  accounts?: TenantAccountService | undefined;
}

/** What the mailbox routes read, save and check (`§12`). */
export interface MailApiDependencies {
  account: Pick<MailAccountStore, "credentials" | "remove" | "save" | "view">;
  /** The connection check; the route rate-limits it before calling. */
  testConnection: (credentials: MailboxCredentials) => Promise<MailTestResult>;
}

const JsonBodySchema = z.json();

/** One job in the onboarding preview (`§7.0`). */
interface MatchPreviewItem {
  id: string;
  title: string;
  company: string;
  place: string | null;
  score: number | null;
}

/** The one request shape `POST /api/v1/resume` accepts; the shared contract only fixes the answer. */
const ResumeUploadRequestSchema = z.object({
  pdfBase64: z
    .string()
    .min(1)
    .max(16 * 1024 * 1024),
  filename: z.string().min(1).max(255).optional(),
});

/** Hono's middleware may end without a response; naming it keeps the explicit return type honest. */
const NO_RESPONSE = undefined;

function errorBody(code: string, message: string) {
  return { error: { code, message } };
}

/** The `GET /api/v1/matches` query keys; a missing or empty value means the field was not asked for. */
const MATCHES_QUERY_KEYS = [
  "sort",
  "family",
  "workMode",
  "minScore",
  "state",
  "limit",
  "cursor",
] as const;

/** The Matches query values the request actually carried. */
type MatchesQueryInput = Partial<
  Record<(typeof MATCHES_QUERY_KEYS)[number], string>
>;

/**
 * Reads only the Matches query the contract knows, ignoring anything else in the URL.
 * @param params The request's search parameters.
 * @returns The present values, ready for the shared query schema.
 */
function matchesQueryOf(params: URLSearchParams): MatchesQueryInput {
  const query: MatchesQueryInput = {};

  for (const key of MATCHES_QUERY_KEYS) {
    const value = params.get(key);

    if (value !== null && value !== "") {
      query[key] = value;
    }
  }

  return query;
}

/**
 * Adds the additive account block to a detail the UI reads.
 *
 * The application service knows nothing about accounts, so the route asks the account service for the job's
 * state; a build without the flow (a unit test) leaves the field absent.
 *
 * @param dependencies The API dependencies.
 * @param detail The application detail.
 * @returns The detail with `account` when the flow is wired.
 */
function withAccount(
  dependencies: EngineApiDependencies,
  detail: ApplicationDetail,
): ApplicationDetail {
  if (dependencies.accounts === undefined) {
    return detail;
  }

  return { ...detail, account: dependencies.accounts.view(detail.id) };
}

/**
 * Turns a typed account refusal into its status and code, and adds `Retry-After` for a rate limit.
 *
 * @param context The request.
 * @param error The thrown refusal.
 * @returns The response, or rethrows an unknown error.
 */
function accountRefusal(
  context: Context,
  error: AccountFlowError | AccountGateError,
) {
  if (error instanceof AccountGateError) {
    return context.json(errorBody(error.code, error.code), 422);
  }

  if (error.retryAfterMs !== undefined) {
    context.header(
      "Retry-After",
      String(Math.max(1, Math.ceil(error.retryAfterMs / 1000))),
    );
  }

  let status: 409 | 422 | 429 = 422;

  if (error.code === "account_rate_limited") {
    status = 429;
  } else if (
    error.code === "account_not_discovered" ||
    error.code === "account_exists" ||
    error.code === "account_in_flight"
  ) {
    status = 409;
  }

  return context.json(errorBody(error.code, error.code), status);
}

/**
 * Lets one background account run finish and records a value-free failure.
 *
 * @param run The run the route started.
 * @param logger The logger that records the failure name.
 */
async function reportAccountFailure(
  run: Promise<unknown>,
  logger: Logger,
): Promise<void> {
  try {
    await run;
  } catch (error) {
    // A page URL can carry a verification token, so only the error's name is recorded, never its message.
    logger.error("account.flow_failed", {
      name: error instanceof Error ? error.name : "unknown",
    });
  }
}

async function readJsonBody(
  context: Context,
): Promise<z.output<typeof JsonBodySchema>> {
  const body = await readOptionalJsonBody(context);

  if (body === null) {
    throw new BodyError("a request body is required");
  }

  return body;
}

async function readOptionalJsonBody(
  context: Context,
): Promise<z.output<typeof JsonBodySchema> | null> {
  const text = await context.req.text();

  if (text.trim().length === 0) {
    return null;
  }

  let raw: unknown;

  try {
    raw = JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new BodyError("the request body is not valid JSON");
    }

    throw error;
  }

  const parsed = JsonBodySchema.safeParse(raw);

  if (!parsed.success) {
    throw new BodyError("the request body is not valid JSON");
  }

  return parsed.data;
}

function applicationErrorStatus(
  status: number,
): 400 | 401 | 403 | 404 | 409 | 500 {
  if (
    status === 400 ||
    status === 401 ||
    status === 403 ||
    status === 404 ||
    status === 409
  ) {
    return status;
  }

  return 500;
}

function badRequest(context: Context, message: string) {
  return context.json(errorBody("invalid_request", message), 400);
}

function billingErrorStatus(
  code: InstanceType<typeof BillingError>["code"],
): 400 | 401 | 409 | 502 | 503 {
  if (code === "signed_out") {
    return 401;
  }

  if (code === "plan_active" || code === "billing_customer_missing") {
    return 409;
  }

  if (code === "browser_unavailable" || code === "stripe_error") {
    return 502;
  }

  return 503;
}

function refusalMessage(code: string): string {
  if (code === "forbidden_origin") {
    return "this Origin may not call the engine";
  }

  if (code === "forbidden_host") {
    return "the engine only answers loopback Hosts";
  }

  return "a valid bearer token is required";
}

/**
 * Builds the engine app.
 * @param dependencies The services every route reads through.
 * @returns The Hono app; `server.ts` wraps it with WebSocket upgrades.
 */
export function createEngineApp(dependencies: EngineApiDependencies): Hono {
  const app = new Hono();

  const onboardingDeps = (): OnboardingDependencies => {
    const deps: OnboardingDependencies = {
      ai: dependencies.ai ?? null,
      clock: dependencies.clock,
      database: dependencies.database,
      profiles: () => dependencies.store.getSearchProfiles(),
      vault: dependencies.vault,
    };

    if (dependencies.identity !== undefined) {
      deps.identity = dependencies.identity;
    }

    return deps;
  };

  // Once the device token is gone, onboarding must ask for sign-in again rather than resume past it.
  const clearSignedIn = (): void => {
    if (readOnboardingProgress(onboardingDeps()).signedIn) {
      markOnboarding(
        { clock: dependencies.clock, database: dependencies.database },
        { signedIn: false },
      );
    }
  };

  app.use("*", async (context, next): Promise<Response | undefined> => {
    const url = new URL(context.req.url);

    if (context.req.method === "OPTIONS") {
      const origin = context.req.header("origin");

      if (origin === undefined || origin.length === 0) {
        return context.body(null, 204);
      }

      if (!isOriginAllowed(origin, dependencies.security)) {
        return context.json(
          errorBody("forbidden_origin", "origin refused"),
          403,
        );
      }

      for (const [key, value] of corsHeaders(origin)) {
        context.header(key, value);
      }

      return context.body(null, 204);
    }

    const apiRoute =
      url.pathname === "/api" || url.pathname.startsWith("/api/");

    const decision = apiRoute
      ? authorizeRequest(context.req.raw, url, dependencies.security)
      : authorizeStaticRequest(context.req.raw, url, dependencies.security);

    if (decision.allowed) {
      for (const [key, value] of corsHeaders(decision.origin)) {
        context.header(key, value);
      }
    }

    if (!decision.allowed) {
      return context.json(
        errorBody(decision.code, refusalMessage(decision.code)),
        decision.status,
      );
    }

    await next();

    return NO_RESPONSE;
  });

  app.get("/api/v1/health", (context) =>
    context.json(
      HealthResponseSchema.parse(
        dependencies.health.response(dependencies.database.sqlite),
      ),
    ),
  );

  app.post("/api/v1/auth/sign-in", async (context) => {
    if (dependencies.auth === undefined) {
      return context.json(
        errorBody("auth_unavailable", "this engine cannot sign in"),
        503,
      );
    }

    try {
      const { url } = await dependencies.auth.start();

      return context.json(AuthSignInResponseSchema.parse({ ok: true, url }));
    } catch {
      return context.json(
        errorBody("browser_unavailable", "the system browser did not open"),
        502,
      );
    }
  });

  app.get("/api/v1/auth/server", async (context) =>
    context.json(
      AuthServerResponseSchema.parse({
        reachable: (await dependencies.auth?.serverReachable()) ?? false,
      }),
    ),
  );

  app.get("/api/v1/pairing", async (context) => {
    if (dependencies.pairing === undefined) {
      return context.json({ error: "unavailable" }, 503);
    }

    try {
      return context.json(
        PairingStatusResponseSchema.parse(await dependencies.pairing.status()),
      );
    } catch {
      return context.json({ error: "unavailable" }, 409);
    }
  });

  app.post("/api/v1/pairing/start", async (context) => {
    if (dependencies.pairing === undefined) {
      return context.json({ error: "unavailable" }, 503);
    }

    try {
      return context.json(
        PairingStartResponseSchema.parse(await dependencies.pairing.start()),
      );
    } catch {
      return context.json({ error: "unavailable" }, 409);
    }
  });

  app.post("/api/v1/pairing/confirm", async (context) => {
    const parsed = PairingConfirmRequestSchema.safeParse(
      await context.req.json().catch(() => null),
    );

    if (dependencies.pairing === undefined || !parsed.success) {
      return context.json({ error: "invalid" }, 422);
    }

    const kept = await dependencies.pairing.confirm(parsed.data.code);

    return kept
      ? context.json({ ok: true })
      : context.json({ error: "code_mismatch" }, 409);
  });

  app.post("/api/v1/pairing/forget", (context) => {
    dependencies.pairing?.forget();

    return context.json({ ok: true });
  });

  app.post("/api/v1/auth/sign-out", (context) => {
    dependencies.auth?.signOut();
    clearSignedIn();

    return context.json(AuthSignOutResponseSchema.parse({ ok: true }));
  });

  app.get("/api/v1/me", async (context) => {
    if (dependencies.auth === undefined) {
      return context.json(
        errorBody("signed_out", "sign in to use the account features"),
        401,
      );
    }

    const outcome = await dependencies.auth.me();

    if (outcome.kind === "signed_out") {
      clearSignedIn();

      return context.json(
        errorBody("signed_out", "sign in to use the account features"),
        401,
      );
    }

    if (outcome.kind === "unreachable") {
      return context.json(
        errorBody(
          "server_unreachable",
          "the Overture account server could not be reached",
        ),
        503,
      );
    }

    return context.json(MeResponseSchema.parse(outcome.me));
  });

  app.get("/api/v1/billing", async (context) => {
    if (dependencies.auth === undefined) {
      return context.json(
        errorBody("signed_out", "sign in to see the plan"),
        401,
      );
    }

    const outcome = await dependencies.auth.billing();

    if (outcome.kind === "signed_out") {
      clearSignedIn();

      return context.json(
        errorBody("signed_out", "sign in to see the plan"),
        401,
      );
    }

    if (outcome.kind === "unreachable") {
      return context.json(
        errorBody(
          "server_unreachable",
          "the Overture account server could not be reached",
        ),
        503,
      );
    }

    return context.json(BillingResponseSchema.parse(outcome.billing));
  });

  app.post("/api/v1/billing/checkout", async (context) => {
    if (dependencies.auth === undefined) {
      return context.json(
        errorBody("signed_out", "sign in to change the plan"),
        401,
      );
    }

    const parsed = BillingCheckoutRequestSchema.safeParse(
      await readOptionalJsonBody(context),
    );

    if (!parsed.success) {
      return badRequest(context, "plan must be week or month");
    }

    try {
      const { url } = await dependencies.auth.startCheckout(parsed.data.plan);

      return context.json(AuthSignInResponseSchema.parse({ ok: true, url }));
    } catch (error) {
      if (error instanceof BillingError) {
        return context.json(
          errorBody(error.code, error.message),
          billingErrorStatus(error.code),
        );
      }

      throw error;
    }
  });

  app.post("/api/v1/billing/portal", async (context) => {
    if (dependencies.auth === undefined) {
      return context.json(
        errorBody("signed_out", "sign in to manage billing"),
        401,
      );
    }

    try {
      const { url } = await dependencies.auth.openPortal();

      return context.json(AuthSignInResponseSchema.parse({ ok: true, url }));
    } catch (error) {
      if (error instanceof BillingError) {
        return context.json(
          errorBody(error.code, error.message),
          billingErrorStatus(error.code),
        );
      }

      throw error;
    }
  });

  app.get("/api/v1/today", (context) =>
    context.json(TodaySummarySchema.parse(dependencies.store.today())),
  );

  app.get("/api/v1/dashboard", (context) =>
    context.json(
      dashboardOf({
        clock: dependencies.clock,
        database: dependencies.database,
        store: dependencies.store,
        vault: dependencies.vault,
      }),
    ),
  );

  app.get("/api/v1/matches", (context) => {
    const parsed = MatchesQuerySchema.safeParse(
      matchesQueryOf(new URL(context.req.url).searchParams),
    );

    if (!parsed.success) {
      return badRequest(
        context,
        "sort must be score, posted or company; family, work mode, minimum score, state, limit and cursor must match the API",
      );
    }

    try {
      return context.json(
        matchesOf({ database: dependencies.database }, parsed.data),
      );
    } catch (error) {
      if (error instanceof MatchesQueryError) {
        return badRequest(context, error.message);
      }

      throw error;
    }
  });

  app.get("/api/v1/applications", (context) => {
    const requested = context.req.query("state");

    if (requested === undefined) {
      return context.json(
        z
          .array(ApplicationSummarySchema)
          .parse(dependencies.applications.list()),
      );
    }

    const parsed = ApplicationStateSchema.safeParse(requested);

    if (!parsed.success) {
      return badRequest(context, `unknown application state ${requested}`);
    }

    return context.json(
      z
        .array(ApplicationSummarySchema)
        .parse(dependencies.applications.list(parsed.data)),
    );
  });

  app.get("/api/v1/applications/:id", (context) =>
    context.json(
      ApplicationDetailSchema.parse(
        withAccount(
          dependencies,
          dependencies.applications.detail(context.req.param("id")),
        ),
      ),
    ),
  );

  app.post("/api/v1/applications/:id/account", async (context) => {
    if (dependencies.accounts === undefined) {
      return context.json(
        errorBody(
          "account_unavailable",
          "this build does not wire the account flow",
        ),
        503,
      );
    }

    const parsed = AccountCreateRequestSchema.safeParse(
      await readJsonBody(context),
    );

    if (!parsed.success) {
      return badRequest(context, "consent must be create-account");
    }

    if (parsed.data.acceptTerms !== true) {
      return context.json(
        errorBody("terms_not_accepted", "terms_not_accepted"),
        422,
      );
    }

    try {
      const { run } = dependencies.accounts.request(context.req.param("id"), {
        termsUrl: parsed.data.termsUrl,
      });

      void reportAccountFailure(run, dependencies.logger);

      return context.json(
        AccountCreateResponseSchema.parse({ state: "creating" }),
        202,
      );
    } catch (error) {
      if (
        error instanceof AccountFlowError ||
        error instanceof AccountGateError
      ) {
        return accountRefusal(context, error);
      }

      throw error;
    }
  });

  app.post("/api/v1/applications/:id/approve", async (context) => {
    const parsed = ApproveRequestSchema.safeParse(await readJsonBody(context));

    if (!parsed.success) {
      return badRequest(context, "answersHash is required");
    }

    return context.json(
      ApplicationDetailSchema.parse(
        withAccount(
          dependencies,
          dependencies.applications.approve(
            context.req.param("id"),
            parsed.data.answersHash,
          ),
        ),
      ),
    );
  });

  app.post("/api/v1/applications/:id/reject", async (context) => {
    const body = (await readOptionalJsonBody(context)) ?? {};
    const parsed = RejectRequestSchema.safeParse(body);

    if (!parsed.success) {
      return badRequest(context, "reason must be a short string");
    }

    return context.json(
      ApplicationDetailSchema.parse(
        withAccount(
          dependencies,
          dependencies.applications.reject(
            context.req.param("id"),
            parsed.data.reason,
          ),
        ),
      ),
    );
  });

  app.patch("/api/v1/applications/:id/answers", async (context) => {
    const parsed = AnswersPatchRequestSchema.safeParse(
      await readJsonBody(context),
    );

    if (!parsed.success) {
      return badRequest(context, "answers must be a non-empty list of edits");
    }

    return context.json(
      ApplicationDetailSchema.parse(
        withAccount(
          dependencies,
          dependencies.applications.patchAnswers(
            context.req.param("id"),
            parsed.data.answers,
          ),
        ),
      ),
    );
  });

  app.post("/api/v1/needs-you/:id/resolve", async (context) => {
    const parsed = NeedsYouResolveRequestSchema.safeParse(
      await readJsonBody(context),
    );

    if (!parsed.success) {
      return badRequest(
        context,
        "resolution must be resumed, rejected or closed",
      );
    }

    return context.json(
      ApplicationDetailSchema.parse(
        withAccount(
          dependencies,
          dependencies.applications.resolveNeedsYou(
            context.req.param("id"),
            parsed.data.resolution,
          ),
        ),
      ),
    );
  });

  app.get("/api/v1/search-profiles", (context) =>
    context.json(
      SearchProfilesSchema.parse({
        profiles: dependencies.store.getSearchProfiles(),
      }),
    ),
  );

  app.put("/api/v1/search-profiles", async (context) => {
    const parsed = SearchProfilesSchema.safeParse(await readJsonBody(context));

    if (!parsed.success) {
      return badRequest(
        context,
        "profiles must match the search-profile schema",
      );
    }

    const saved = dependencies.store.putSearchProfiles(parsed.data.profiles);

    // §7: preferences are the FreeHire query. Saving them starts a search under the new query and drops work the
    // old one produced, so the board does not keep showing jobs the person just stopped asking for.
    dependencies.beginSearch?.();

    return context.json(
      SearchProfilesSchema.parse({
        profiles: saved,
      }),
    );
  });

  app.get("/api/v1/settings", (context) =>
    context.json(SettingsSchema.parse(dependencies.store.getSettings())),
  );

  app.put("/api/v1/settings", async (context) => {
    const parsed = SettingsSchema.safeParse(await readJsonBody(context));

    if (!parsed.success) {
      return badRequest(context, "settings must match the settings schema");
    }

    return context.json(
      SettingsSchema.parse(dependencies.store.putSettings(parsed.data)),
    );
  });

  const mailTestLimiter = createRateLimiter({
    limit: MAIL_TEST_LIMIT,
    windowMs: MAIL_TEST_WINDOW_MS,
  });

  app.get("/api/v1/mail-account", (context) => {
    const { mail } = dependencies;

    if (mail === undefined) {
      return mailUnavailable(context);
    }

    return context.json(MailAccountViewSchema.parse(mail.account.view()));
  });

  app.put("/api/v1/mail-account", async (context) => {
    const { mail } = dependencies;

    if (mail === undefined) {
      return mailUnavailable(context);
    }

    const parsed = MailAccountUpdateSchema.safeParse(
      await readJsonBody(context),
    );

    if (!parsed.success) {
      return badRequest(
        context,
        "host, the mailbox address and an app password are required",
      );
    }

    if (parsed.data.secure === false) {
      return badRequest(
        context,
        "IMAP over TLS is required, so a plaintext mailbox is refused",
      );
    }

    const host = parseMailHost(parsed.data.host);

    if (host === null) {
      return badRequest(
        context,
        "the host must be a name like imap.gmail.com, optionally with :port",
      );
    }

    return context.json(
      MailAccountViewSchema.parse(
        mail.account.save({
          appPassword: parsed.data.appPassword,
          host: parsed.data.host.trim(),
          user: parsed.data.user,
        }),
      ),
    );
  });

  app.delete("/api/v1/mail-account", (context) => {
    const { mail } = dependencies;

    if (mail === undefined) {
      return mailUnavailable(context);
    }

    mail.account.remove();

    return context.json(MailAccountViewSchema.parse(mail.account.view()));
  });

  app.post("/api/v1/mail-account/test", async (context) => {
    const { mail } = dependencies;

    if (mail === undefined) {
      return mailUnavailable(context);
    }

    if (!mailTestLimiter.take()) {
      return context.json(
        errorBody(
          "mail_test_rate_limited",
          "Too many checks just now. Try again in a minute.",
        ),
        429,
      );
    }

    const credentials = mail.account.credentials();

    if (credentials === null) {
      return badRequest(context, "connect a mailbox before checking it");
    }

    return context.json(
      MailAccountTestResultSchema.parse(await mail.testConnection(credentials)),
    );
  });

  app.get("/api/v1/question-bank", (context) =>
    context.json(
      QuestionBankSchema.parse(dependencies.store.getQuestionBank()),
    ),
  );

  app.put("/api/v1/question-bank", async (context) => {
    const parsed = QuestionBankSchema.safeParse(await readJsonBody(context));

    if (!parsed.success) {
      return badRequest(context, "entries must match the question-bank schema");
    }

    return context.json(
      QuestionBankSchema.parse(dependencies.store.putQuestionBank(parsed.data)),
    );
  });

  app.post("/api/v1/diagnostics", async (context) => {
    const parsed = DiagnosticsRequestSchema.safeParse(
      await readJsonBody(context),
    );

    if (!parsed.success) {
      return badRequest(
        context,
        "includeScreenshots and includeTrace are both required booleans",
      );
    }

    const diagnostics: DiagnosticsDependencies = {
      database: dependencies.database,
      applications: dependencies.applications,
      store: dependencies.store,
      health: dependencies.health,
      logger: dependencies.logger,
      clock: dependencies.clock,
      version: dependencies.version,
      timeZone: dependencies.store.getSettings().timeZone,
    };

    return context.json(buildDiagnosticsBundle(diagnostics, parsed.data));
  });

  app.get("/api/v1/onboarding", (context) =>
    context.json(
      OnboardingProgressSchema.parse(readOnboardingProgress(onboardingDeps())),
    ),
  );

  app.post("/api/v1/onboarding/signed-in", (context) => {
    markOnboarding(
      { clock: dependencies.clock, database: dependencies.database },
      { signedIn: true },
    );

    return context.json(OnboardingStartResponseSchema.parse({ ok: true }));
  });

  app.post("/api/v1/onboarding/plan", (context) => {
    // The plan itself lives on the account server; this only records that the person saw and chose the step.
    markOnboarding(
      { clock: dependencies.clock, database: dependencies.database },
      { planChosen: true },
    );

    return context.json(OnboardingStartResponseSchema.parse({ ok: true }));
  });

  app.post("/api/v1/onboarding/start", (context) => {
    markOnboarding(
      { clock: dependencies.clock, database: dependencies.database },
      { started: true },
    );

    // §7.0 step 5: Start saves the preferences and begins the first search + prep. The search runs in the
    // background, so the screen can move to Review while the first cards are prepared.
    dependencies.beginSearch?.();

    return context.json(OnboardingStartResponseSchema.parse({ ok: true }));
  });

  app.get("/api/v1/facts", (context) =>
    context.json(
      FactsResponseSchema.parse({
        entries: readFactEntries(dependencies),
        facts: readFacts(dependencies),
      }),
    ),
  );

  app.put("/api/v1/facts", async (context) => {
    const parsed = FactsUpdateRequestSchema.safeParse(
      await readJsonBody(context),
    );

    if (!parsed.success) {
      return badRequest(context, "facts must map fact keys to strings");
    }

    const savedFacts = saveFacts(dependencies, parsed.data);

    return context.json(
      FactsResponseSchema.parse({
        entries: readFactEntries(dependencies),
        facts: savedFacts,
      }),
    );
  });

  app.post("/api/v1/resume", async (context) => {
    const parsed = ResumeUploadRequestSchema.safeParse(
      await readJsonBody(context),
    );

    if (!parsed.success) {
      return badRequest(context, "pdfBase64 is required");
    }

    return context.json(
      ResumeReviewSchema.parse(
        await readAndStoreResume(onboardingDeps(), parsed.data),
      ),
    );
  });

  app.get("/api/v1/places", async (context) => {
    const query = (context.req.query("q") ?? "").trim();

    if (query.length < 2 || dependencies.places === undefined) {
      return context.json(PlacesResponseSchema.parse({ places: [] }));
    }

    const places = await dependencies.places(query);

    return context.json(
      PlacesResponseSchema.parse({ places: places.slice(0, 20) }),
    );
  });

  app.get("/api/v1/roles", (context) =>
    context.json(
      RolesResponseSchema.parse({
        categories: ROLE_CATEGORIES.map((category) => ({
          id: category.id,
          name: category.name,
        })),
      }),
    ),
  );

  app.post("/api/v1/matches/count", async (context) => {
    const parsed = MatchCountRequestSchema.safeParse(
      await readJsonBody(context),
    );

    if (!parsed.success) {
      return badRequest(
        context,
        "profile must match the search-profile schema",
      );
    }

    const count =
      dependencies.matchCount === undefined
        ? 0
        : await dependencies.matchCount(parsed.data.profile);

    return context.json(MatchCountResponseSchema.parse({ count }));
  });

  app.get("/api/v1/matches/preview", async (context) => {
    const matches =
      dependencies.matchPreview === undefined
        ? []
        : await dependencies.matchPreview();

    return context.json(MatchPreviewResponseSchema.parse({ matches }));
  });

  app.get("/api/v1/recovery/status", (context) =>
    context.json(
      RecoveryStatusSchema.parse({
        keyPresent: dependencies.recovery !== undefined,
      }),
    ),
  );

  app.post("/api/v1/recovery/export", async (context) => {
    const parsed = RecoveryExportRequestSchema.safeParse(
      await readJsonBody(context),
    );

    if (!parsed.success) {
      return badRequest(
        context,
        "the passphrase must be at least 12 characters",
      );
    }

    if (dependencies.recovery === undefined) {
      return context.json(
        errorBody("recovery_unavailable", "the engine has no master key"),
        500,
      );
    }

    const saved = writeRecoveryFile(
      dependencies.recovery,
      parsed.data.passphrase,
      dependencies.clock.now().toISOString(),
    );

    return context.json(RecoveryExportResponseSchema.parse(saved));
  });

  app.post("/api/v1/recovery/import", async (context) => {
    const parsed = RecoveryImportRequestSchema.safeParse(
      await readJsonBody(context),
    );

    if (!parsed.success) {
      return badRequest(
        context,
        "the file and a 12-character passphrase are required",
      );
    }

    if (dependencies.recovery === undefined) {
      return context.json(
        errorBody("recovery_unavailable", "the engine has no master key"),
        500,
      );
    }

    return context.json(importRecovery(dependencies.recovery, parsed.data));
  });

  app.get("/auth/callback", async (context) => {
    if (dependencies.auth === undefined) {
      return context.json(errorBody("not_found", "no such engine route"), 404);
    }

    const page = await dependencies.auth.handleCallback(
      new URL(context.req.url).searchParams,
    );

    return new Response(page.html, {
      headers: {
        "cache-control": "no-store",
        "content-type": "text/html; charset=utf-8",
        "referrer-policy": "no-referrer",
        "x-content-type-options": "nosniff",
      },
      status: page.status,
    });
  });

  const staticHandler = (context: Context): Response =>
    serveWebDist(
      dependencies.webDistDir ?? null,
      new URL(context.req.url).pathname,
      context.req.method,
    );

  app.on(["GET", "HEAD"], "*", staticHandler);

  app.notFound((context) =>
    context.json(errorBody("not_found", "no such engine route"), 404),
  );

  app.onError((error, context) => {
    if (error instanceof ApplicationError) {
      return context.json(
        errorBody(error.code, error.message),
        applicationErrorStatus(error.status),
      );
    }

    if (error instanceof TransitionError) {
      return context.json(errorBody("transition_refused", error.message), 409);
    }

    if (error instanceof BodyError) {
      return badRequest(context, error.message);
    }

    if (error instanceof OnboardingError) {
      return context.json(errorBody(error.code, error.message), error.status);
    }

    dependencies.logger.error("http.handler_error", {
      name: error.name,
      route: new URL(context.req.url).pathname,
    });

    return context.json(errorBody("internal_error", "the engine failed"), 500);
  });

  return app;
}
