/**
 * The fetch boundary every ATS reader shares (`docs/SPEC.md` §16).
 *
 * A posting URL arrives from FreeHire, so it is untrusted input even though it looks like an employer link.
 * The engine's own API listens on loopback, the desktop may sit on a home network, and a cloud host can expose
 * metadata on a link-local address: a crafted posting URL that reaches any of those turns the reader into a
 * request inside the user's machine or network. The readers therefore fetch only an `https` URL whose host is
 * publicly routable, and refuse everything else before a socket opens. An injected fetcher (the fixture seam in
 * tests) is trusted code and bypasses this check.
 */

/** IPv4 ranges that are loopback, private, link-local, or "this network". */
const PRIVATE_IPV4 = [
  /^0\./u,
  /^10\./u,
  /^127\./u,
  /^169\.254\./u,
  /^172\.(?:1[6-9]|2\d|3[01])\./u,
  /^192\.168\./u,
] as const;

/** IPv6 prefixes that are loopback, link-local, unique-local, or a mapped private IPv4. */
const PRIVATE_IPV6 = [
  /^::1$/u,
  /^::ffff:(?:127|10|192\.168|169\.254)\./u,
  /^f[cd][0-9a-f]{2}:/u,
  /^fe80:/u,
] as const;

const INTERNAL_HOST_SUFFIXES = [
  ".internal",
  ".lan",
  ".local",
  ".localhost",
] as const;

const isPrivateHostname = (hostname: string) => {
  const host = hostname.toLowerCase();

  if (host === "localhost" || host.endsWith(".localhost")) {
    return true;
  }

  if (INTERNAL_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
    return true;
  }

  if (host.startsWith("[") || host.includes(":")) {
    const address = host.replaceAll(/[[\]]/gu, "");

    return PRIVATE_IPV6.some((prefix) => prefix.test(address));
  }

  return PRIVATE_IPV4.some((prefix) => prefix.test(host));
};

/**
 * Whether a URL is safe for the default fetcher to open.
 *
 * @param raw The posting URL from FreeHire.
 * @returns True only for an https URL on a publicly routable host.
 */
export function isPublicPostingUrl(raw: string): boolean {
  let url: URL;

  try {
    url = new URL(raw);
  } catch {
    return false;
  }

  if (url.protocol !== "https:") {
    return false;
  }

  return !isPrivateHostname(url.hostname);
}

/**
 * Refuses a posting URL that would let a crafted link reach the user's own machine or network.
 *
 * @param raw The posting URL about to be fetched.
 * @throws {Error} When the URL is not https or its host is loopback, private, link-local or internal.
 */
export function assertPublicPostingUrl(raw: string): void {
  if (!isPublicPostingUrl(raw)) {
    throw new Error(
      `refusing to fetch a posting URL that is not a public https address: ${raw}`,
    );
  }
}
