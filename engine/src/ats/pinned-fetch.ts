/**
 * The request side of the posting boundary (`docs/SPEC.md` §16).
 *
 * `isPublicPostingUrl` refuses a bad literal, but a public name can still resolve to a private address, and DNS can
 * change between the check and the connection. This module resolves the host once, refuses the whole host if any
 * answer is not globally routable, and then connects to that one checked address. The original hostname stays in
 * the `Host` header and in TLS SNI, so the certificate and the virtual host are still the posting's, while the
 * socket cannot be redirected to loopback, a home-network service or cloud metadata.
 *
 * Redirects are followed here, one hop at a time, and every target is checked and pinned again; a redirect is
 * never handed to the runtime's own follower. Tests inject a resolver and a connector, so no test touches DNS or a
 * network.
 */

import { lookup } from "node:dns/promises";
import { request as httpsRequest } from "node:https";
import type { RequestOptions } from "node:https";
import { isIP } from "node:net";

import { assertPublicPostingUrl, isPublicAddress } from "./fetch-guard.ts";

/** The largest body a posting read may buffer. */
export const MAX_POSTING_BYTES = 4 * 1024 * 1024;

/** How long one pinned request may take. */
export const PINNED_TIMEOUT_MS = 20_000;

/** How many redirects a posting fetch follows before refusing. */
export const MAX_POSTING_REDIRECTS = 5;

/** One method the posting fetcher needs. */
export type PinnedMethod = "GET" | "HEAD" | "POST";

/** The DNS answers for one host, as text addresses. */
export type HostResolver = (hostname: string) => Promise<readonly string[]>;

/** Everything the connector needs to open one checked connection. */
export interface PinnedRequest {
  /** The checked address the socket must use. */
  address: string;
  /** The request body, for a POST. */
  body: string | undefined;
  /** The caller's headers, without `Host`. */
  headers: Readonly<Record<string, string>>;
  /** The original hostname, without brackets, for the `Host` header. */
  host: string;
  method: PinnedMethod;
  /** The path and query, exactly as requested. */
  path: string;
  port: number;
  /** The TLS server name, or null when the original host is an IP literal. */
  servername: string | null;
}

/** What one pinned exchange returned. */
export interface PinnedAnswer {
  body: string;
  location: string | null;
  status: number;
}

/** Opens one connection to an already checked address. */
export type PinnedConnector = (request: PinnedRequest) => Promise<PinnedAnswer>;

/** What a caller may ask a posting fetch for. */
export interface PinnedFetchInit {
  body?: string | undefined;
  headers?: Readonly<Record<string, string>> | undefined;
  method?: PinnedMethod | undefined;
}

/** A fetch that always goes through a checked, pinned connection. */
export type PinnedFetcher = (
  url: string,
  init?: PinnedFetchInit,
) => Promise<PinnedAnswer>;

/** The seams a test replaces and the production defaults. */
export interface PinnedFetcherOptions {
  connect?: PinnedConnector | undefined;
  maxBytes?: number | undefined;
  maxRedirects?: number | undefined;
  resolve?: HostResolver | undefined;
  timeoutMs?: number | undefined;
}

/**
 * Resolves a hostname through the system resolver, keeping every answer.
 * @param hostname The hostname to resolve.
 * @returns The IPv4 and IPv6 answers.
 */
async function resolveWithDns(hostname: string): Promise<readonly string[]> {
  const answers = await lookup(hostname, { all: true, order: "verbatim" });

  return answers.map((answer) => answer.address);
}

/**
 * The bracketed form of a URL hostname back to a bare address.
 * @param hostname A URL hostname, possibly bracketed for IPv6.
 * @returns The address without brackets.
 */
function bareHost(hostname: string): string {
  return hostname.replaceAll(/[[\]]/gu, "");
}

/**
 * The `Host` header value, keeping a non-default port and bracketing IPv6.
 * @param host The bare hostname or address.
 * @param port The port the request uses.
 * @returns The header value.
 */
function hostHeaderOf(host: string, port: number): string {
  const shown = isIP(host) === 6 ? `[${host}]` : host;

  return port === 443 ? shown : `${shown}:${String(port)}`;
}

/**
 * The first `Location` header.
 * @param value The response header value.
 * @returns The location, or null when none was sent.
 */
function locationOf(value: string | string[] | undefined): string | null {
  return Array.isArray(value) ? (value[0] ?? null) : (value ?? null);
}

/**
 * The exact `https.request` options for one pinned request: the checked address, the original Host and SNI.
 * @param request The checked request.
 * @returns The options the connector hands to `https.request`.
 */
export function connectionOptions(request: PinnedRequest): RequestOptions {
  const headers =
    request.body === undefined
      ? { ...request.headers }
      : {
          ...request.headers,
          "content-length": String(Buffer.byteLength(request.body)),
        };

  const settings: RequestOptions = {
    agent: false,
    headers,
    host: request.address,
    method: request.method,
    path: request.path,
    port: request.port,
  };

  if (request.servername !== null) {
    settings.servername = request.servername;
  }

  return settings;
}

/**
 * The production connector: one `https.request` to the checked address, with the original Host and SNI.
 * @param options The timeout and body ceiling.
 * @returns The connector.
 */
export function createHttpsConnector(
  options: {
    maxBytes?: number | undefined;
    timeoutMs?: number | undefined;
  } = {},
): PinnedConnector {
  const maxBytes = options.maxBytes ?? MAX_POSTING_BYTES;
  const timeoutMs = options.timeoutMs ?? PINNED_TIMEOUT_MS;

  return async (request) =>
    await new Promise<PinnedAnswer>((resolve, reject) => {
      const outgoing = httpsRequest(connectionOptions(request), (response) => {
        const chunks: Buffer[] = [];
        let bytes = 0;

        response.on("data", (chunk: Buffer) => {
          bytes += chunk.byteLength;

          if (bytes > maxBytes) {
            response.destroy();
            reject(new Error("refusing a posting reply larger than the cap"));

            return;
          }

          chunks.push(chunk);
        });

        response.on("end", () => {
          resolve({
            body: Buffer.concat(chunks).toString("utf8"),
            location: locationOf(response.headers.location),
            status: response.statusCode ?? 0,
          });
        });

        response.on("error", reject);
      });

      outgoing.on("error", reject);
      outgoing.setTimeout(timeoutMs, () => {
        outgoing.destroy(new Error("the posting request timed out"));
      });

      if (request.body !== undefined) {
        outgoing.write(request.body);
      }

      outgoing.end();
    });
}

/**
 * Builds a posting fetcher with injectable resolution and connection.
 * @param options The resolver, connector and bounds; production uses DNS and https.
 * @returns The fetcher.
 */
export function createPinnedFetcher(
  options: PinnedFetcherOptions = {},
): PinnedFetcher {
  const resolve = options.resolve ?? resolveWithDns;

  const connect =
    options.connect ??
    createHttpsConnector({
      maxBytes: options.maxBytes,
      timeoutMs: options.timeoutMs,
    });

  const maxRedirects = options.maxRedirects ?? MAX_POSTING_REDIRECTS;

  async function attempt(
    url: string,
    init: PinnedFetchInit,
    hop: number,
  ): Promise<PinnedAnswer> {
    // The literal and scheme checks come first, so a mapped IPv6 literal is refused before any resolver runs.
    assertPublicPostingUrl(url);

    const parsed = new URL(url);
    const host = bareHost(parsed.hostname);
    const literal = isIP(host) !== 0;
    const port = parsed.port === "" ? 443 : Number(parsed.port);
    const addresses = literal ? [host] : await resolve(host);

    if (addresses.length === 0) {
      throw new Error(
        `refusing to fetch a posting URL that resolves nowhere: ${host}`,
      );
    }

    if (!addresses.every((address) => isPublicAddress(address))) {
      throw new Error(
        `refusing to fetch a posting URL whose host resolves to a private address: ${host}`,
      );
    }

    const answer = await connect({
      address: addresses[0] ?? host,
      body: init.body,
      headers: {
        ...init.headers,
        host: hostHeaderOf(host, port),
      },
      host,
      method: init.method ?? "GET",
      path: `${parsed.pathname}${parsed.search}`,
      port,
      servername: literal ? null : host,
    });

    const isRedirect = answer.status >= 300 && answer.status < 400;

    if (
      !isRedirect ||
      answer.location === null ||
      answer.location.trim() === ""
    ) {
      return answer;
    }

    if (hop >= maxRedirects) {
      throw new Error(
        "refusing to follow more redirects than a posting read allows",
      );
    }

    const next = new URL(answer.location, url).toString();
    const method = init.method ?? "GET";

    // A 301/302/303 turns a POST into a GET, as a browser does; a 307/308 keeps the method and body.
    const redirected =
      method === "POST" && answer.status !== 307 && answer.status !== 308
        ? { headers: init.headers, method: "GET" as const }
        : { body: init.body, headers: init.headers, method };

    return await attempt(next, redirected, hop + 1);
  }

  return async (url, init = {}) => await attempt(url, init, 0);
}

/** The one production fetcher every reader shares. */
export const pinnedFetchText: PinnedFetcher = createPinnedFetcher();
