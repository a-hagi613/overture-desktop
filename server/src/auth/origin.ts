/**
 * Defence-in-depth for cookie-authenticated writes (`docs/SPEC.md` §16).
 *
 * A request the browser marks cross-site, or whose `Origin` is neither the public origin nor the request's own
 * origin, is refused before any handler runs. A server-to-server call (the engine) sends no `Origin` and carries
 * no ambient cookie authority of its own, so it is not affected; bearer-token routes are likewise immune.
 */

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Whether a request's `Origin` is acceptable.
 * @param request The incoming request.
 * @param publicOrigin The configured public origin.
 * @returns True when the request is same-origin or has no `Origin` at all.
 */
export function originAllowed(request: Request, publicOrigin: string): boolean {
  const origin = request.headers.get("origin");

  if (origin === null) {
    return true;
  }

  const allowed = new Set([publicOrigin, new URL(request.url).origin]);

  return allowed.has(origin);
}

/**
 * Refuses a cross-site write.
 * @param request The incoming request.
 * @param publicOrigin The configured public origin.
 * @returns A 403 response when the write is cross-site, else null.
 */
export function crossSiteRefusal(
  request: Request,
  publicOrigin: string,
): Response | null {
  if (SAFE_METHODS.has(request.method)) {
    return null;
  }

  if (request.headers.get("sec-fetch-site") === "cross-site") {
    return refuseCrossSite();
  }

  return originAllowed(request, publicOrigin) ? null : refuseCrossSite();
}

function refuseCrossSite(): Response {
  return Response.json({ error: "cross_site_request" }, { status: 403 });
}
