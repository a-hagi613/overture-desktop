/**
 * Which Web Push endpoints the server may call (`docs/SPEC.md` §13).
 *
 * A subscription endpoint comes from the browser, so it is a URL the server would fetch on a user's say-so. Only
 * the known push services are allowed; anything else, including a private address, is refused before any request.
 */

const PUSH_SERVICE_HOSTS = [
  "fcm.googleapis.com",
  "updates.push.services.mozilla.com",
  "web.push.apple.com",
  "notify.windows.com",
] as const;

/**
 * Decides whether the server may POST a push to an endpoint.
 * @param endpoint The endpoint URL the browser sent.
 * @returns True only for an https URL with no credentials or port on a known push service.
 */
export function isAllowedPushEndpoint(endpoint: string): boolean {
  let url: URL;

  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }

  if (
    url.protocol !== "https:" ||
    url.username !== "" ||
    url.password !== "" ||
    url.port !== ""
  ) {
    return false;
  }

  const host = url.hostname.toLowerCase();

  return PUSH_SERVICE_HOSTS.some(
    (allowed) => host === allowed || host.endsWith(`.${allowed}`),
  );
}
