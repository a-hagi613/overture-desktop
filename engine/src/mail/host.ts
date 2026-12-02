/**
 * Reading the mailbox host the user typed (`docs/SPEC.md` §12, §15).
 *
 * The `mail_account` row keeps exactly the three columns §14.1 lists (host, user, app password), so the port
 * travels in the host field as `host[:port]`: Gmail, Outlook and iCloud all default to 993 and the Settings
 * screen shows a plain host name. A port is accepted so a self-hosted mailbox, and the end-to-end fixture, can
 * point at a non-standard one.
 *
 * IMAP over TLS is the only connection this app opens; there is no plaintext option to validate.
 */

/** The port every documented provider uses. */
export const DEFAULT_IMAPS_PORT = 993;

/** A parsed mailbox host. */
export interface ParsedMailHost {
  /** The host name, without a port. */
  host: string;
  /** The port, defaulted to 993. */
  port: number;
  /** Always true: the mailbox is only ever reached over TLS. */
  secure: true;
}

const HOST_WITH_PORT =
  /^(?<host>[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?)(?::(?<port>\d{1,5}))?$/u;

/**
 * Parses the host a person typed, or the one a test supplies.
 *
 * @param raw The host, optionally with `:port`.
 * @returns The host and port, or null when the value is not a host name with an optional port.
 */
export function parseMailHost(raw: string): ParsedMailHost | null {
  const match = HOST_WITH_PORT.exec(raw.trim());
  const host = match?.groups?.["host"];

  if (host === undefined || host === "") {
    return null;
  }

  const portText = match?.groups?.["port"];

  if (portText === undefined) {
    return { host, port: DEFAULT_IMAPS_PORT, secure: true };
  }

  const port = Number(portText);

  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    return null;
  }

  return { host, port, secure: true };
}

/**
 * Renders a parsed host back into the one string the row stores.
 *
 * @param parsed The parsed host.
 * @returns `host:port`.
 */
export function formatMailHost(parsed: ParsedMailHost) {
  return `${parsed.host}:${String(parsed.port)}`;
}
