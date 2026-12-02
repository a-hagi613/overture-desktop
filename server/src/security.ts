/**
 * Response hardening shared by every route (`docs/SPEC.md` §16).
 *
 * The pages load nothing from anywhere; API responses are never cached. The HSTS header is added only when the
 * request itself arrived over https, so local `wrangler dev` stays usable.
 */

export const CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "style-src 'unsafe-inline'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "base-uri 'none'",
  // A browser applies `form-action` to each redirect after a form POST, so the checkout and portal forms
  // need the two Stripe hosts their 303s point at (`§11.2`).
  "form-action 'self' https://accounts.google.com https://checkout.stripe.com https://billing.stripe.com",
  "frame-ancestors 'none'",
].join("; ");

export const BASE_SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  // `same-origin`, not `no-referrer`: Chrome sends `Origin: null` on a same-origin form POST when the
  // policy is `no-referrer`, and the account page's checkout, portal and sign-out forms are then refused
  // as cross-site (`§16`). `same-origin` still sends no referrer to any other site.
  "Referrer-Policy": "same-origin",
  "X-Frame-Options": "DENY",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
};

const NO_STORE_PATHS = [
  "/v1/",
  "/api/auth/",
  "/desktop/",
  "/sign-in",
  "/account",
] as const;

/**
 * Adds the security headers and the right cache policy to one response.
 * @param response The handler's response.
 * @param request The request being served.
 * @returns A response with the headers, never mutating the original.
 */
export function hardenResponse(response: Response, request: Request): Response {
  const url = new URL(request.url);
  const headers = new Headers(response.headers);

  for (const [name, value] of Object.entries(BASE_SECURITY_HEADERS)) {
    if (!headers.has(name)) {
      headers.set(name, value);
    }
  }

  if (!headers.has("Content-Security-Policy")) {
    headers.set("Content-Security-Policy", CONTENT_SECURITY_POLICY);
  }

  if (url.protocol === "https:" && !headers.has("Strict-Transport-Security")) {
    headers.set(
      "Strict-Transport-Security",
      "max-age=31536000; includeSubDomains",
    );
  }

  if (
    NO_STORE_PATHS.some((prefix) => url.pathname.startsWith(prefix)) &&
    !headers.has("Cache-Control")
  ) {
    headers.set("Cache-Control", "no-store");
  }

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
