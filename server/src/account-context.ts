/**
 * What every AccountDO route shares: the database, configuration, clock, rate limiter and the small request
 * helpers that turn a bearer token or cookie into the signed-in account.
 */

import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { z } from "zod";

import type { ServerDb } from "./db.ts";
import type { ServerEnv } from "./env.ts";
import {
  publicOrigin,
  DEVICE_TOKEN_TTL_MS,
  COOKIE_TOKEN_TTL_MS,
} from "./env.ts";
import { parseCookies } from "./auth/cookies.ts";
import { resolveToken, touchSession } from "./auth/session.ts";
import type { SessionUser } from "./auth/session.ts";
import type { RateLimiter } from "./auth/rate-limit.ts";

export const SESSION_COOKIE = "overture_session";
export const OAUTH_COOKIE = "overture_oauth";

export interface AccountContext {
  env: ServerEnv;
  db: ServerDb;
  limiter: RateLimiter;
  now: () => number;
}

export type AppContext = Context<{ Bindings: ServerEnv }>;

/**
 * The origin every URL and cookie is built from.
 * @param c The request context.
 * @param context The shared route context.
 * @returns The configured public origin.
 */
export function originFor(c: AppContext, context: AccountContext): string {
  return publicOrigin(c.req.raw, context.env);
}

/**
 * Whether the request itself came over https, which decides the `Secure` cookie flag.
 * @param request The incoming request.
 * @returns True for https.
 */
export function isSecure(request: Request): boolean {
  return new URL(request.url).protocol === "https:";
}

/**
 * The raw bearer token on a request.
 * @param request The incoming request.
 * @returns The token, or null when no bearer header is present.
 */
export function bearerToken(request: Request): string | null {
  const header = request.headers.get("authorization");

  if (header === null) {
    return null;
  }

  const match = /^Bearer (?<token>.+)$/u.exec(header.trim());

  return match?.groups?.token ?? null;
}

/**
 * Reads the signed-in account from a bearer token or the session cookie, rolling the expiry forward.
 * @param c The request context.
 * @param context The shared route context.
 * @returns The session, or null when nobody is signed in.
 */
export async function readAccount(
  c: AppContext,
  context: AccountContext,
): Promise<SessionUser | null> {
  const bearer = bearerToken(c.req.raw);

  if (bearer !== null) {
    const session = await resolveToken(
      context.db,
      bearer,
      context.now(),
      "session",
    );

    if (session !== null) {
      touchSession(context.db, session, context.now(), DEVICE_TOKEN_TTL_MS);
    }

    return session;
  }

  const cookie = parseCookies(c.req.header("cookie") ?? null).get(
    SESSION_COOKIE,
  );

  if (cookie === undefined) {
    return null;
  }

  const session = await resolveToken(
    context.db,
    cookie,
    context.now(),
    "session",
  );

  if (session !== null) {
    touchSession(context.db, session, context.now(), COOKIE_TOKEN_TTL_MS);
  }

  return session;
}

/**
 * Refuses a request with one JSON error body.
 * @param c The request context.
 * @param status The HTTP status.
 * @param error A short, stable code.
 * @returns The response.
 */
export function fail(
  c: AppContext,
  status: ContentfulStatusCode,
  error: string,
): Response {
  return c.json({ error }, status);
}

export interface ParsedBody<T> {
  ok: true;
  data: T;
}

export interface RejectedBody {
  ok: false;
  response: Response;
}

/**
 * Parses and validates a JSON body.
 * @param c The request context.
 * @param schema The Zod schema for the body.
 * @returns The parsed body or the 400 response to return.
 */
export async function readJson<T>(
  c: AppContext,
  schema: z.ZodType<T>,
): Promise<ParsedBody<T> | RejectedBody> {
  let body: unknown;

  try {
    body = await c.req.json();
  } catch {
    return { ok: false, response: fail(c, 400, "invalid_json") };
  }

  const parsed = schema.safeParse(body);

  return parsed.success
    ? { ok: true, data: parsed.data }
    : { ok: false, response: fail(c, 400, "invalid_request") };
}

/**
 * The response when a route needs a signed-in account but has none.
 * @param c The request context.
 * @returns A 401 response.
 */
export function unauthorized(c: AppContext): Response {
  return fail(c, 401, "unauthorized");
}
