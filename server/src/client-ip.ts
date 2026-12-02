/**
 * The shared client-IP reader for rate limiting.
 *
 * On Cloudflare, `cf-connecting-ip` is written by the edge and cannot be spoofed by a client. Under
 * `wrangler dev` it falls back to the loopback address. The Worker never stores an IP (`§14.2`).
 */

const CLIENT_IP_HEADER = "cf-connecting-ip";
const LOCAL_CLIENT_IP = "127.0.0.1";

function isIpv4(value: string): boolean {
  const parts = value.split(".");

  if (parts.length !== 4) {
    return false;
  }

  return parts.every((part) => {
    if (!/^\d{1,3}$/u.test(part)) {
      return false;
    }

    const octet = Number(part);

    return octet >= 0 && octet <= 255;
  });
}

function isIpv6(value: string): boolean {
  return (
    value.includes(":") && value.length <= 45 && /^[0-9a-f:.]+$/iu.test(value)
  );
}

/**
 * Whether a header value is a bare IP literal.
 * @param value The candidate.
 * @returns True for IPv4 or IPv6 text.
 */
export function isIpLiteral(value: string): boolean {
  return isIpv4(value) || isIpv6(value);
}

/**
 * The caller's address for a rate-limit bucket.
 * @param request The incoming request.
 * @returns A bare IP literal.
 */
export function clientIp(request: Request): string {
  const candidate = request.headers.get(CLIENT_IP_HEADER)?.trim() ?? "";

  return isIpLiteral(candidate) ? candidate : LOCAL_CLIENT_IP;
}
