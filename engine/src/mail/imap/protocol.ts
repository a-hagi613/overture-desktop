/**
 * A deliberately small IMAP4rev1 client (`docs/SPEC.md` §12).
 *
 * The engine uses the user's mailbox for one thing: reading the verification code a Workday or SuccessFactors
 * tenant sends while an application is being submitted. So this client speaks only what that needs — `LOGIN`,
 * `EXAMINE INBOX`, `UID SEARCH`, `UID FETCH` and `LOGOUT` — and nothing that changes a mailbox. `EXAMINE` opens
 * the mailbox read-only and `BODY.PEEK[]` fetches without setting `\Seen`, so the user's mail looks untouched.
 *
 * The transport is injected: production passes an encrypted socket (`transport.ts`), tests pass a scripted
 * conversation. That keeps the protocol parsing (the part that actually breaks) testable without a server.
 */

/** The bytes-on-the-wire half of one IMAP connection. */
export interface ImapTransport {
  /** Reads one CRLF-terminated line, without the terminator. */
  readLine: () => Promise<string>;
  /** Reads exactly `count` bytes, as text (an IMAP literal). */
  readBytes: (count: number) => Promise<string>;
  /** Writes one already-framed command line. */
  write: (line: string) => Promise<void>;
  /** Closes the connection. Safe to call twice. */
  close: () => Promise<void>;
}

/** A command the server answered with NO or BAD, or a reply that broke the protocol. */
export class ImapCommandError extends Error {
  readonly status: "NO" | "BAD" | "PROTOCOL";
  readonly command: string;

  constructor(
    message: string,
    status: "NO" | "BAD" | "PROTOCOL",
    command: string,
  ) {
    super(message);
    this.name = "ImapCommandError";
    this.status = status;
    this.command = command;
  }
}

/** The server rejected the mailbox credentials. */
export class ImapAuthError extends ImapCommandError {
  constructor(command: string, reply: string) {
    super(
      "the mail server rejected the mailbox login; check the address and app password",
      "NO",
      command,
    );
    this.name = "ImapAuthError";
    this.reply = reply;
  }

  readonly reply: string;
}

/** One completed command: the final tagged status and every untagged line it produced. */
export interface ImapReply {
  status: "OK" | "NO" | "BAD";
  lines: string[];
  /** The contents of any literal (`{n}`) the server sent, in order. */
  literals: string[];
}

/**
 * Escapes a value for an IMAP quoted string.
 *
 * @param value The raw value.
 * @returns The value inside quotes, with quotes and backslashes escaped.
 */
const quoted = (value: string) =>
  `"${value.replaceAll(/["\\]/gu, String.raw`\$&`)}"`;

const LITERAL_END = /\{(?<count>\d+)\}$/u;

const TAGGED_LINE = (tag: string) =>
  new RegExp(`^${tag} (?<status>OK|NO|BAD)\\b`, "u");

/**
 * One IMAP conversation.
 *
 * A session is opened, used for one poll and closed; nothing is cached between polls, so a mailbox that is
 * briefly unreachable only loses the poll it was in.
 */
export class ImapSession {
  readonly #transport: ImapTransport;
  #tag = 0;

  private constructor(transport: ImapTransport) {
    this.#transport = transport;
  }

  /**
   * Reads the server greeting and returns a session ready for a command.
   *
   * @param transport The connected transport.
   * @returns The session.
   * @throws {ImapCommandError} When the greeting is not `* OK`.
   */
  static async open(transport: ImapTransport): Promise<ImapSession> {
    const greeting = await transport.readLine();

    if (!/^\* (?:OK|PREAUTH)\b/iu.test(greeting)) {
      await transport.close();

      throw new ImapCommandError(
        "the mail server did not greet the connection",
        "PROTOCOL",
        "greeting",
      );
    }

    return new ImapSession(transport);
  }

  /**
   * Runs one tagged command and collects its untagged lines and literals.
   *
   * @param command The command text, without its tag.
   * @returns The completed reply.
   */
  async #command(command: string): Promise<ImapReply> {
    this.#tag += 1;

    const tag = `o${String(this.#tag)}`;
    const lines: string[] = [];
    const literals: string[] = [];

    await this.#transport.write(`${tag} ${command}`);

    return await this.#readReply(tag, lines, literals);
  }

  /**
   * Reads reply lines until the tagged status, collecting literals on the way.
   *
   * @param tag The command's tag.
   * @param lines The untagged lines read so far.
   * @param literals The literals read so far.
   * @returns The completed reply.
   */
  async #readReply(
    tag: string,
    lines: string[],
    literals: string[],
  ): Promise<ImapReply> {
    const line = await this.#transport.readLine();
    const literal = LITERAL_END.exec(line);

    if (literal?.groups?.["count"] !== undefined) {
      literals.push(
        await this.#transport.readBytes(Number(literal.groups["count"])),
      );

      return await this.#readReply(tag, lines, literals);
    }

    const tagged = TAGGED_LINE(tag).exec(line);
    const status = tagged?.groups?.["status"];

    if (status === "OK" || status === "NO" || status === "BAD") {
      return { literals, lines, status };
    }

    // A server may put a bare CRLF after a literal; it carries no reply and is not kept.
    if (line !== "") {
      lines.push(line);
    }

    return await this.#readReply(tag, lines, literals);
  }

  /**
   * Runs a command that must answer OK.
   *
   * @param command The command text.
   * @returns The reply.
   */
  async #ok(command: string): Promise<ImapReply> {
    const reply = await this.#command(command);

    if (reply.status !== "OK") {
      throw new ImapCommandError(
        `the mail server answered ${reply.status} to ${command}`,
        reply.status,
        command,
      );
    }

    return reply;
  }

  /**
   * Signs in with an app password.
   *
   * @param user The mailbox address.
   * @param appPassword The app password; never logged.
   * @throws {ImapAuthError} When the server refuses the credentials.
   */
  async login(user: string, appPassword: string): Promise<void> {
    const command = `LOGIN ${quoted(user)} ${quoted(appPassword)}`;
    const reply = await this.#command(command);

    if (reply.status !== "OK") {
      throw new ImapAuthError(command, reply.lines.join(" "));
    }
  }

  /** Opens `INBOX` read-only, so no flag or message can change. */
  async examineInbox(): Promise<void> {
    await this.#ok("EXAMINE INBOX");
  }

  /**
   * Lists the UIDs of messages delivered since a date.
   *
   * @param since The earliest delivery date.
   * @returns The matching UIDs, oldest first.
   */
  async searchSince(since: Date): Promise<number[]> {
    const reply = await this.#ok(`UID SEARCH SINCE ${imapDate(since)}`);
    const search = reply.lines.find((line) => /^\* SEARCH\b/u.test(line));

    if (search === undefined) {
      return [];
    }

    return search
      .replace(/^\* SEARCH/u, "")
      .trim()
      .split(/\s+/u)
      .filter((part) => part !== "")
      .map(Number)
      .filter((uid) => Number.isInteger(uid) && uid > 0);
  }

  /**
   * Fetches one message whole, without setting `\Seen`.
   *
   * @param uid The message's UID.
   * @returns The raw RFC822 message, headers and body.
   */
  async fetchMessage(uid: number): Promise<string> {
    const reply = await this.#ok(`UID FETCH ${String(uid)} (BODY.PEEK[])`);

    return reply.literals[0] ?? "";
  }

  /** Says goodbye; a mailbox that already dropped the connection is fine. */
  async logout(): Promise<void> {
    try {
      await this.#command("LOGOUT");
    } finally {
      await this.#transport.close();
    }
  }
}

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

/**
 * Formats a date the way IMAP's `SINCE` wants it: `1-Dec-2026`, no leading zero.
 *
 * @param date The date to format.
 * @returns The IMAP date string.
 */
export function imapDate(date: Date) {
  const month = MONTHS[date.getUTCMonth()] ?? "Jan";

  return `${String(date.getUTCDate())}-${month}-${String(date.getUTCFullYear())}`;
}
