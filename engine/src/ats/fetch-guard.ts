/**
 * The fetch boundary every ATS reader shares (`docs/SPEC.md` §16).
 *
 * A posting URL arrives from FreeHire, so it is untrusted input even though it looks like an employer link.
 * The engine's own API listens on loopback, the desktop may sit on a home network, and a cloud host can expose
 * metadata on a link-local address: a crafted posting URL that reaches any of those turns the reader into a
 * request inside the user's machine or network.
 *
 * The URL check below is only the first line: it refuses a non-https URL, embedded credentials and a literal
 * private host. The actual request goes through `pinned-fetch.ts`, which resolves the host, refuses any private
 * answer, and connects to the checked address with the original Host and SNI, so DNS cannot rebind between the
 * check and the connection.
 */

import { isIP } from "node:net";

/** Host suffixes that only ever name something on the local machine or its network. */
const INTERNAL_HOST_SUFFIXES = [
  ".corp",
  ".home",
  ".internal",
  ".lan",
  ".local",
  ".localhost",
] as const;

/**
 * The bracketed form of a URL hostname back to a bare address.
 * @param hostname A URL hostname, possibly bracketed for IPv6.
 * @returns The lower-case address without brackets.
 */
function bareAddress(hostname: string): string {
  return hostname.replaceAll(/[[\]]/gu, "").toLowerCase();
}

/**
 * The four IPv4 octets, or null when the text is not IPv4.
 * @param text A dotted IPv4 address.
 * @returns The octets.
 */
function ipv4Bytes(text: string): Uint8Array | null {
  const parts = text.split(".");

  if (parts.length !== 4) {
    return null;
  }

  const bytes = new Uint8Array(4);

  for (const [index, part] of parts.entries()) {
    if (!/^\d{1,3}$/u.test(part)) {
      return null;
    }

    const value = Number(part);

    if (value > 255) {
      return null;
    }

    bytes[index] = value;
  }

  return bytes;
}

/**
 * Whether an IPv4 address is globally routable.
 * @param bytes The four octets.
 * @returns False for private, loopback, link-local, CGNAT, documentation, multicast and reserved space.
 */
function isPublicIpv4(bytes: Uint8Array): boolean {
  const [a = 0, b = 0, c = 0] = bytes;

  if (a === 0 || a === 10 || a === 127) {
    return false;
  }

  if (a === 100 && b >= 64 && b <= 127) {
    return false;
  }

  if (a === 169 && b === 254) {
    return false;
  }

  if (a === 172 && b >= 16 && b <= 31) {
    return false;
  }

  if (a === 192 && b === 168) {
    return false;
  }

  if (a === 192 && b === 0 && (c === 0 || c === 2)) {
    return false;
  }

  if (a === 192 && b === 88 && c === 99) {
    return false;
  }

  if (a === 198 && (b === 18 || b === 19)) {
    return false;
  }

  if (a === 198 && b === 51 && c === 100) {
    return false;
  }

  if (a === 203 && b === 0 && c === 113) {
    return false;
  }

  return a < 224;
}

/**
 * Expands an IPv6 address into its 16 bytes, including an embedded IPv4 tail.
 * @param text A bare IPv6 address, without brackets or a zone id.
 * @returns The bytes, or null when the text is not IPv6.
 */
function ipv6Bytes(text: string): Uint8Array | null {
  if (text.includes("%")) {
    return null;
  }

  const halves = text.split("::");

  if (halves.length > 2) {
    return null;
  }

  const head = parseGroups(halves[0] ?? "");
  const tail = halves.length === 2 ? parseGroups(halves[1] ?? "") : [];

  if (head === null || tail === null) {
    return null;
  }

  const missing = 8 - head.length - tail.length;

  if (halves.length === 2 ? missing < 1 : missing !== 0) {
    return null;
  }

  const groups = [
    ...head,
    ...Array.from({ length: Math.max(0, missing) }, () => 0),
    ...tail,
  ];

  const bytes = new Uint8Array(16);

  for (const [index, group] of groups.entries()) {
    bytes[index * 2] = Math.floor(group / 256);
    bytes[index * 2 + 1] = group % 256;
  }

  return bytes;
}

/**
 * Expands one half of an IPv6 address into numeric groups, handling an embedded IPv4 tail.
 * @param part The colon-separated groups on one side of `::`, or the whole address.
 * @returns The groups, or null when the half is malformed.
 */
function parseGroups(part: string): number[] | null {
  if (part === "") {
    return [];
  }

  const groups: number[] = [];

  for (const [index, group] of part.split(":").entries()) {
    if (group.includes(".")) {
      const embedded = ipv4Bytes(group);

      if (embedded === null || index !== part.split(":").length - 1) {
        return null;
      }

      groups.push(
        (embedded[0] ?? 0) * 256 + (embedded[1] ?? 0),
        (embedded[2] ?? 0) * 256 + (embedded[3] ?? 0),
      );
      continue;
    }

    if (!/^[0-9a-f]{1,4}$/u.test(group)) {
      return null;
    }

    groups.push(Number.parseInt(group, 16));
  }

  return groups;
}

/**
 * Whether an IPv6 address is globally routable, after unwrapping IPv4-mapped and IPv4-compatible forms.
 * @param bytes The 16 bytes.
 * @returns False for loopback, unspecified, link-local, unique-local, multicast, documentation and non-global space.
 */
function isPublicIpv6(bytes: Uint8Array): boolean {
  const allZero = bytes.every((byte) => byte === 0);

  if (allZero) {
    return false;
  }

  const firstTenZero = bytes.slice(0, 10).every((byte) => byte === 0);

  if (firstTenZero && bytes[10] === 0xff && bytes[11] === 0xff) {
    return isPublicIpv4(bytes.slice(12));
  }

  if (bytes.slice(0, 12).every((byte) => byte === 0)) {
    return isPublicIpv4(bytes.slice(12));
  }

  const first = bytes[0] ?? 0;

  if (first >= 0xfc && first <= 0xfd) {
    return false;
  }

  if (first === 0xfe && (bytes[1] ?? 0) >= 0x80 && (bytes[1] ?? 0) <= 0xbf) {
    return false;
  }

  if (first === 0xff) {
    return false;
  }

  if (
    first === 0x20 &&
    bytes[1] === 0x01 &&
    bytes[2] === 0x0d &&
    bytes[3] === 0xb8
  ) {
    return false;
  }

  // Only 2000::/3 is global unicast.
  return first >= 0x20 && first <= 0x3f;
}

/**
 * Whether an address is globally routable, after normalising an IPv4-mapped or IPv4-compatible IPv6 form.
 * @param address An IPv4 or IPv6 literal, with or without brackets.
 * @returns False for anything a posting URL must not reach.
 */
export function isPublicAddress(address: string): boolean {
  const bare = bareAddress(address.trim());

  if (isIP(bare) === 4) {
    const bytes = ipv4Bytes(bare);

    return bytes !== null && isPublicIpv4(bytes);
  }

  if (isIP(bare) === 6) {
    const bytes = ipv6Bytes(bare);

    return bytes !== null && isPublicIpv6(bytes);
  }

  return false;
}

/**
 * Whether a URL is safe for the default fetcher to open.
 * @param raw The posting URL from FreeHire.
 * @returns True only for an https URL on a publicly routable literal host or a public-looking hostname.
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

  if (url.username !== "" || url.password !== "") {
    return false;
  }

  const host = bareAddress(url.hostname);

  if (isIP(host) !== 0) {
    return isPublicAddress(host);
  }

  if (host === "" || !host.includes(".")) {
    return false;
  }

  return !INTERNAL_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix));
}

/**
 * Refuses a posting URL that would let a crafted link reach the user's own machine or network.
 * @param raw The posting URL about to be fetched.
 * @throws {Error} When the URL is not https, carries credentials, or names a local/private host.
 */
export function assertPublicPostingUrl(raw: string): void {
  if (!isPublicPostingUrl(raw)) {
    throw new Error(
      `refusing to fetch a posting URL that is not a public https address: ${raw}`,
    );
  }
}
