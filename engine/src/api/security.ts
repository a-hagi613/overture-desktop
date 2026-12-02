/**
 * The engine's request gate (`docs/SPEC.md` §4.1, §16).
 *
 * Every route runs behind three checks: the `Host` must be loopback, a present `Origin` must be the shell's, and
 * the bearer token must match the one the shell wrote to stdin. WebSockets run the same checks on the connect
 * request, before the upgrade, so an unauthenticated socket is never opened.
 */

import { secretsMatch } from "../db/crypto.ts";

/** The loopback names a browser may use for the engine. */
export const LOOPBACK_HOSTNAMES = [
  "127.0.0.1",
  "localhost",
  "::1",
  "[::1]",
] as const;

/** What the gate needs to know. */
export interface ApiSecurityConfig {
  /** The one-time token the shell passes over stdin. */
  token: string;
  /** The exact origins the shell may load the UI from. */
  allowedOrigins: readonly string[];
  /** Extra loopback host names; empty in production. */
  extraHosts?: readonly string[];
}

/** One gate decision. */
export interface SecurityDecision {
  allowed: boolean;
  status: 200 | 401 | 403;
  code: string;
  /** The request's Origin, when it had one, for CORS headers. */
  origin: string | null;
}

function allowedDecision(origin: string | null): SecurityDecision {
  return { allowed: true, status: 200, code: "ok", origin };
}

function refused(
  status: 401 | 403,
  code: string,
  origin: string | null,
): SecurityDecision {
  return { allowed: false, status, code, origin };
}

/**
 * Reads the bearer token from the header, or from the query when the caller allows it.
 * @param request The request.
 * @param url The parsed request URL.
 * @param allowQuery Whether a `?token=` is accepted (WebSocket connects only).
 * @returns The token, or null when the request carried none.
 */
export function requestToken(
  request: Request,
  url: URL,
  allowQuery = false,
): string | null {
  const header = request.headers.get("authorization");

  if (header?.toLowerCase().startsWith("bearer ") === true) {
    return header.slice("bearer ".length).trim();
  }

  if (!allowQuery) {
    return null;
  }

  const query = url.searchParams.get("token");

  return query === null || query.length === 0 ? null : query;
}

function hostnameOf(request: Request, url: URL): string | null {
  const host = request.headers.get("host");

  if (host === null || host.length === 0) {
    return url.hostname;
  }

  try {
    return new URL(`http://${host}`).hostname;
  } catch (error) {
    if (error instanceof TypeError) {
      return null;
    }

    throw error;
  }
}

/** Options for one gate check. */
export interface AuthorizeOptions {
  /** Accept `?token=` as the bearer token; WebSocket connects need it because browsers cannot set headers. */
  allowQueryToken?: boolean;
}

/**
 * Whether an Origin header names one of the shell's allowed origins.
 * @param origin The raw Origin header, or null.
 * @param config The token and allowed origins.
 * @returns True for null (no browser Origin) or an exact allowed origin.
 */
export function isOriginAllowed(
  origin: string | null,
  config: ApiSecurityConfig,
): boolean {
  if (origin === null || origin.length === 0) {
    return true;
  }

  const normalized = origin.replace(/\/$/u, "");

  return config.allowedOrigins
    .map((allowed) => allowed.replace(/\/$/u, ""))
    .includes(normalized);
}

/**
 * Checks only the Host and Origin of a request for the built UI.
 *
 * A browser navigation and a `<script src>` never carry the bearer header, so the static surface is guarded by
 * the loopback Host and the shell's Origin alone. It must never be used for an `/api/*` route.
 *
 * @param request The request.
 * @param url The parsed request URL.
 * @param config The allowed origins and extra hosts.
 * @returns The decision; `allowed` is true only when the Host and Origin pass.
 */
export function authorizeStaticRequest(
  request: Request,
  url: URL,
  config: ApiSecurityConfig,
): SecurityDecision {
  const origin = request.headers.get("origin");

  const normalizedOrigin =
    origin === null || origin.length === 0 ? null : origin.replace(/\/$/u, "");

  const hostname = hostnameOf(request, url);

  const allowedHosts = new Set<string>([
    ...LOOPBACK_HOSTNAMES,
    ...(config.extraHosts ?? []).map((host) => host.toLowerCase()),
  ]);

  if (hostname === null || !allowedHosts.has(hostname.toLowerCase())) {
    return refused(403, "forbidden_host", normalizedOrigin);
  }

  if (!isOriginAllowed(normalizedOrigin, config)) {
    return refused(403, "forbidden_origin", normalizedOrigin);
  }

  return allowedDecision(normalizedOrigin);
}

/**
 * Checks the Host, Origin and bearer token in that order.
 * @param request The request.
 * @param url The parsed request URL.
 * @param config The token, allowed origins and extra hosts.
 * @param options Whether a query token is accepted.
 * @returns The decision; `allowed` is true only when all three checks pass.
 */
export function authorizeRequest(
  request: Request,
  url: URL,
  config: ApiSecurityConfig,
  options: AuthorizeOptions = {},
): SecurityDecision {
  const origin = request.headers.get("origin");

  const normalizedOrigin =
    origin === null || origin.length === 0 ? null : origin.replace(/\/$/u, "");

  const hostname = hostnameOf(request, url);

  const allowedHosts = new Set<string>([
    ...LOOPBACK_HOSTNAMES,
    ...(config.extraHosts ?? []).map((host) => host.toLowerCase()),
  ]);

  if (hostname === null || !allowedHosts.has(hostname.toLowerCase())) {
    return refused(403, "forbidden_host", normalizedOrigin);
  }

  if (!isOriginAllowed(normalizedOrigin, config)) {
    return refused(403, "forbidden_origin", normalizedOrigin);
  }

  const token = requestToken(request, url, options.allowQueryToken ?? false);

  if (token === null || !secretsMatch(token, config.token)) {
    return refused(401, "unauthorized", normalizedOrigin);
  }

  return allowedDecision(normalizedOrigin);
}

/** One header as a `[name, value]` pair; arrays keep the name and value typed. */
export type CorsHeader = readonly [string, string];

/**
 * The CORS headers a response may carry, locked to an allowed shell origin.
 * @param origin The request's Origin, already checked.
 * @returns The headers, empty when there is no allowed origin.
 */
export function corsHeaders(origin: string | null): CorsHeader[] {
  if (origin === null) {
    return [];
  }

  return [
    ["Access-Control-Allow-Origin", origin],
    ["Access-Control-Allow-Headers", "authorization, content-type"],
    ["Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, OPTIONS"],
    ["Access-Control-Max-Age", "600"],
    ["Vary", "Origin"],
  ];
}
