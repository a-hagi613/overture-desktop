/**
 * The small HTTP layer identity resolution needs: a HEAD-only redirect walk with the SSRF checks `SPEC` §7.2 asks
 * for.
 *
 * FreeHire's `apply_url` is a link out to an employer, so the engine follows it as a browser would — except that it
 * sends HEAD, never runs JavaScript, never follows more than three hops, and refuses a URL that points somewhere a
 * desktop app has no business opening: a non-HTTP scheme, embedded credentials, a non-standard port, a single-label
 * or private host, or an IP literal. A redirect may not downgrade HTTPS to HTTP.
 */

import type { FetchLike } from "./source.ts";

/** FreeHire's `apply_url` may redirect at most this many times (`SPEC` §7.2). */
export const MAX_REDIRECT_HOPS = 3;

export const DEFAULT_REDIRECT_TIMEOUT_MS = 10_000;

export interface HttpHop {
  url: string;
  status: number;
  location: string | null;
}

export type UrlProblem =
  "unparseable" | "scheme" | "credentials" | "host" | "port" | "downgrade";

export type WalkFailure =
  | { reason: Exclude<UrlProblem, "unparseable">; url: string }
  | { reason: "unparseable"; url: string }
  | { reason: "network"; url: string }
  | { reason: "too_many_hops"; url: string }
  | { reason: "missing_location"; url: string }
  | { reason: "no_location_target"; url: string };

export type RedirectWalk =
  | { ok: true; finalUrl: string; status: number; hops: readonly HttpHop[] }
  | ({ ok: false; hops: readonly HttpHop[] } & WalkFailure);

const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/u;

const PRIVATE_HOST_SUFFIXES = [
  ".localhost",
  ".local",
  ".internal",
  ".home",
  ".lan",
  ".corp",
] as const;

/**
 * Whether a host names something only reachable from this machine or its private network.
 * @param hostname A URL hostname, lower case.
 * @returns True for localhost, a private suffix, a single-label host or an IP literal.
 */
export function isPrivateHostname(hostname: string): boolean {
  const host = hostname.toLowerCase();

  if (host === "" || host === "localhost" || host.startsWith("[")) {
    return true;
  }

  if (IPV4.test(host) || host.includes(":")) {
    return true;
  }

  if (PRIVATE_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
    return true;
  }

  return !host.includes(".");
}

/**
 * Reads a URL and says why it is unsafe to request, if it is.
 * @param candidate The absolute URL to open.
 * @param cameFromHttps Whether the hop before it was HTTPS, so a downgrade is refused.
 * @returns The problem, or null for an HTTPS (or first-hop HTTP) public URL on a standard port.
 */
export function urlProblem(
  candidate: string,
  cameFromHttps: boolean,
): UrlProblem | null {
  let url: URL;

  try {
    url = new URL(candidate);
  } catch {
    return "unparseable";
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return "scheme";
  }

  if (url.username !== "" || url.password !== "") {
    return "credentials";
  }

  if (isPrivateHostname(url.hostname)) {
    return "host";
  }

  if (url.port !== "" && url.port !== "80" && url.port !== "443") {
    return "port";
  }

  return url.protocol === "http:" && cameFromHttps ? "downgrade" : null;
}

/**
 * Removes FreeHire's `utm_*` tracking parameters from a target, keeping every other query parameter and the
 * fragment.
 * @param target The absolute URL to clean.
 * @returns The cleaned URL, or the input when it does not parse.
 */
export function stripTrackingParams(target: string): string {
  let parsed: URL;

  try {
    parsed = new URL(target);
  } catch {
    return target;
  }

  const keys = parsed.searchParams.keys().toArray();

  for (const key of keys) {
    if (key.startsWith("utm_")) {
      parsed.searchParams.delete(key);
    }
  }

  return parsed.toString();
}

export interface WalkOptions {
  fetchImpl?: FetchLike | undefined;
  userAgent: string;
  maxRedirects?: number | undefined;
  timeoutMs?: number | undefined;
}

/**
 * Follows up to three HEAD redirects from a FreeHire link to the employer's page.
 * @param startUrl The absolute URL to request.
 * @param options The fetcher, User-Agent and bounds.
 * @returns The final URL and status, or the walk's failure and the URL it reached.
 */
export async function walkHeadRedirects(
  startUrl: string,
  options: WalkOptions,
): Promise<RedirectWalk> {
  const fetchImpl: FetchLike =
    options.fetchImpl ?? (async (url, init) => await fetch(url, init));

  const maxRedirects = options.maxRedirects ?? MAX_REDIRECT_HOPS;
  const timeoutMs = options.timeoutMs ?? DEFAULT_REDIRECT_TIMEOUT_MS;

  async function walk(
    current: string,
    hop: number,
    previousWasHttps: boolean,
    hops: readonly HttpHop[],
  ): Promise<RedirectWalk> {
    const problem = urlProblem(current, previousWasHttps);

    if (problem !== null) {
      return { hops, ok: false, reason: problem, url: current };
    }

    let response: Response;

    try {
      response = await fetchImpl(current, {
        headers: { "user-agent": options.userAgent },
        method: "HEAD",
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      return { hops, ok: false, reason: "network", url: current };
    }

    const location = response.headers.get("location");

    await response.body?.cancel();

    const seen = [...hops, { location, status: response.status, url: current }];
    const isRedirect = response.status >= 300 && response.status < 400;

    if (!isRedirect) {
      return {
        finalUrl: current,
        hops: seen,
        ok: true,
        status: response.status,
      };
    }

    if (location === null || location.trim() === "") {
      return {
        hops: seen,
        ok: false,
        reason: "missing_location",
        url: current,
      };
    }

    if (hop >= maxRedirects) {
      return { hops: seen, ok: false, reason: "too_many_hops", url: current };
    }

    let target: string;

    try {
      target = new URL(location, current).toString();
    } catch {
      return {
        hops: seen,
        ok: false,
        reason: "no_location_target",
        url: current,
      };
    }

    return walk(target, hop + 1, new URL(current).protocol === "https:", seen);
  }

  return walk(startUrl, 0, false, []);
}
