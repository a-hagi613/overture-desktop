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
  ApplicationDetailSchema,
  ApplicationStateSchema,
  ApplicationSummarySchema,
  ApproveRequestSchema,
  DiagnosticsRequestSchema,
  HealthResponseSchema,
  NeedsYouResolveRequestSchema,
  QuestionBankSchema,
  RejectRequestSchema,
  SearchProfilesSchema,
  SettingsSchema,
  TodaySummarySchema,
} from "@overture/shared/api";
import { ApplicationError } from "../core/applications.ts";
import { TransitionError } from "@overture/shared/state-machine";
import type { ApplicationService } from "../core/applications.ts";
import type { Clock } from "../core/clock.ts";
import type { EngineStore } from "../core/store.ts";
import type { EngineDatabase } from "../db/open.ts";
import { buildDiagnosticsBundle } from "../obs/diagnostics.ts";
import type { DiagnosticsDependencies } from "../obs/diagnostics.ts";
import type { HealthService } from "../obs/health.ts";
import type { Logger } from "../obs/logger.ts";
import { authorizeRequest, corsHeaders, isOriginAllowed } from "./security.ts";
import type { ApiSecurityConfig } from "./security.ts";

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
}

const JsonBodySchema = z.json();

/** Hono's middleware may end without a response; naming it keeps the explicit return type honest. */
const NO_RESPONSE = undefined;

function errorBody(code: string, message: string) {
  return { error: { code, message } };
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

    const decision = authorizeRequest(
      context.req.raw,
      url,
      dependencies.security,
    );

    for (const [key, value] of corsHeaders(decision.origin)) {
      context.header(key, value);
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

  app.get("/api/v1/today", (context) =>
    context.json(TodaySummarySchema.parse(dependencies.store.today())),
  );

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
        dependencies.applications.detail(context.req.param("id")),
      ),
    ),
  );

  app.post("/api/v1/applications/:id/approve", async (context) => {
    const parsed = ApproveRequestSchema.safeParse(await readJsonBody(context));

    if (!parsed.success) {
      return badRequest(context, "answersHash is required");
    }

    return context.json(
      ApplicationDetailSchema.parse(
        dependencies.applications.approve(
          context.req.param("id"),
          parsed.data.answersHash,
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
        dependencies.applications.reject(
          context.req.param("id"),
          parsed.data.reason,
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
        dependencies.applications.patchAnswers(
          context.req.param("id"),
          parsed.data.answers,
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
        dependencies.applications.resolveNeedsYou(
          context.req.param("id"),
          parsed.data.resolution,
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

    return context.json(
      SearchProfilesSchema.parse({
        profiles: dependencies.store.putSearchProfiles(parsed.data.profiles),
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

    dependencies.logger.error("http.handler_error", {
      name: error.name,
      route: new URL(context.req.url).pathname,
    });

    return context.json(errorBody("internal_error", "the engine failed"), 500);
  });

  return app;
}
