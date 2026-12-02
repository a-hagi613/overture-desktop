/**
 * Cookie parsing and writing for the browser session and the signed OAuth state.
 *
 * Every cookie is `HttpOnly`, `SameSite=Lax`, `Path=/` and `Secure` on https, so no script and no cross-site form
 * ever carries the session. Values are opaque tokens or HMAC-signed payloads; nothing readable is stored.
 */

export interface CookieOptions {
  maxAgeSeconds: number;
  secure: boolean;
}

/**
 * Reads the request's cookies.
 * @param header The `Cookie` header, or null.
 * @returns Name to value; the last occurrence of a repeated name wins.
 */
export function parseCookies(header: string | null): Map<string, string> {
  const cookies = new Map<string, string>();

  if (header === null) {
    return cookies;
  }

  for (const part of header.split(";")) {
    const equals = part.indexOf("=");

    if (equals === -1) {
      continue;
    }

    const name = part.slice(0, equals).trim();
    const value = part.slice(equals + 1).trim();

    if (name !== "") {
      cookies.set(name, value);
    }
  }

  return cookies;
}

/**
 * Serialises one cookie.
 * @param name The cookie name.
 * @param value The cookie value.
 * @param options Its lifetime and whether the request was https.
 * @returns The `Set-Cookie` value.
 */
export function serialiseCookie(
  name: string,
  value: string,
  options: CookieOptions,
): string {
  const parts = [
    `${name}=${value}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${String(Math.max(0, Math.floor(options.maxAgeSeconds)))}`,
  ];

  if (options.secure) {
    parts.push("Secure");
  }

  return parts.join("; ");
}

/**
 * Serialises a cookie that removes itself.
 * @param name The cookie name.
 * @param secure Whether the request was https.
 * @returns The `Set-Cookie` value.
 */
export function clearCookie(name: string, secure: boolean): string {
  return serialiseCookie(name, "", { maxAgeSeconds: 0, secure });
}
