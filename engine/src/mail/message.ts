/**
 * Just enough RFC822 to read a verification email (`docs/SPEC.md` §12).
 *
 * A tenant's code mail is a plain transactional message: a `From`, a `Subject`, and one text part. This module
 * turns the raw message IMAP returned into those fields and readable text, decoding the two transfer encodings
 * and the encoded-word headers mail providers actually use. An HTML-only body goes through the runtime's real
 * HTML parser (`html-text.ts`), never a tag-stripping pattern. Anything it cannot read comes back as empty
 * text, never as an exception that would abort a poll.
 */

import { htmlToText } from "./html-text.ts";

/** One message, as the code reader sees it. */
export interface MailMessage {
  uid: number;
  /** The raw `From` header, addresses and all. */
  from: string;
  subject: string;
  /** The raw `Date` header, or null when the message has none. */
  date: string | null;
  /** The readable text of the message, HTML converted to text and entities decoded. */
  text: string;
}

const HEADER_LINE = /^(?<name>[!-9;-~]+):\s*(?<value>.*)$/u;

/**
 * Unfolds header lines and returns them by lower-case name, first value wins.
 *
 * @param block The header block.
 * @returns The headers.
 */
function parseHeaders(block: string): Map<string, string> {
  const headers = new Map<string, string>();
  let current = "";

  for (const line of block.split(/\r?\n/u)) {
    if (/^[ \t]/u.test(line) && current !== "") {
      current = `${current} ${line.trim()}`;
      continue;
    }

    if (current !== "") {
      const match = HEADER_LINE.exec(current);
      const name = match?.groups?.["name"]?.toLowerCase();

      if (name !== undefined) {
        headers.set(name, match?.groups?.["value"]?.trim() ?? "");
      }
    }

    current = line;
  }

  const last = HEADER_LINE.exec(current);
  const lastName = last?.groups?.["name"]?.toLowerCase();

  if (lastName !== undefined && !headers.has(lastName)) {
    headers.set(lastName, last?.groups?.["value"]?.trim() ?? "");
  }

  return headers;
}

const decodeBase64 = (value: string) => {
  try {
    return Buffer.from(value.replaceAll(/\s+/gu, ""), "base64").toString(
      "utf8",
    );
  } catch {
    return "";
  }
};

const decodeQuotedPrintable = (value: string) =>
  value
    .replaceAll(/[=]\r?\n/gu, "")
    .replaceAll(/[=](?<hex>[0-9A-F]{2})/giu, (_match, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16)),
    );

/**
 * Decodes a byte string in the charset an encoded word declares.
 *
 * @param charset The declared charset, lower case.
 * @param bytes The bytes.
 * @returns The decoded text.
 */
function decodeCharset(charset: string, bytes: Uint8Array) {
  switch (charset) {
    case "iso-8859-1": {
      return new TextDecoder("latin1").decode(bytes);
    }

    case "windows-1252": {
      return new TextDecoder("windows-1252").decode(bytes);
    }

    default: {
      return new TextDecoder("utf-8").decode(bytes);
    }
  }
}

/**
 * Decodes RFC2047 encoded words in a header value (`=?UTF-8?B?…?=`), which is how tenants send non-ASCII
 * subjects and display names.
 *
 * @param value The raw header value.
 * @returns The decoded value.
 */
export function decodeEncodedWords(value: string) {
  return value.replaceAll(
    /[=]\?(?<charset>[^?]+)\?(?<encoding>[BbQq])\?(?<text>[^?]*)\?=/gu,
    (match, charset: string, encoding: string, text: string) => {
      const bytes =
        encoding.toUpperCase() === "B"
          ? Buffer.from(text.replaceAll(/\s+/gu, ""), "base64")
          : Buffer.from(
              decodeQuotedPrintable(text.replaceAll("_", " ")),
              "binary",
            );

      return decodeCharset(charset.toLowerCase(), new Uint8Array(bytes));
    },
  );
}

interface Part {
  headers: Map<string, string>;
  body: string;
}

const bodyOf = (part: Part) => {
  const encoding = part.headers.get("content-transfer-encoding")?.toLowerCase();

  if (encoding === "base64") {
    return decodeBase64(part.body);
  }

  if (encoding === "quoted-printable") {
    return decodeQuotedPrintable(part.body);
  }

  return part.body;
};

const boundaryOf = (headers: Map<string, string>) => {
  const contentType = headers.get("content-type") ?? "";
  const match = /boundary="?(?<boundary>[^";\s]+)"?/iu.exec(contentType);

  return match?.groups?.["boundary"] ?? null;
};

/**
 * Splits a multipart body into its parts.
 *
 * @param body The body.
 * @param boundary The boundary without its leading dashes.
 * @returns The parts, each with its own headers.
 */
function splitParts(body: string, boundary: string): Part[] {
  const marker = `--${boundary}`;

  return body
    .split(marker)
    .slice(1)
    .filter((chunk) => !chunk.trim().startsWith("--"))
    .map((chunk) => {
      const [rawHeaders = "", ...rest] = chunk
        .replace(/^\r?\n/u, "")
        .split(/\r?\n\r?\n/u);

      return { body: rest.join("\n\n"), headers: parseHeaders(rawHeaders) };
    });
}

/**
 * The one part worth reading: text/plain first, then text/html.
 *
 * @param parts The multipart body's parts, in page order.
 * @returns The chosen part, or null when neither text kind is present.
 */
const readablePart = (parts: readonly Part[]): Part | null =>
  parts.find((part) =>
    (part.headers.get("content-type") ?? "")
      .toLowerCase()
      .startsWith("text/plain"),
  ) ??
  parts.find((part) =>
    (part.headers.get("content-type") ?? "")
      .toLowerCase()
      .startsWith("text/html"),
  ) ??
  null;

const isHtml = (part: Part) =>
  (part.headers.get("content-type") ?? "")
    .toLowerCase()
    .startsWith("text/html");

const plainText = (value: string) => value.replaceAll(/\s+/gu, " ").trim();

/**
 * Reads the text a person would read out of a raw message.
 *
 * @param raw The whole RFC822 message.
 * @returns Plain text, whitespace collapsed.
 */
export async function messageText(raw: string): Promise<string> {
  const [, ...rest] = raw.split(/\r?\n\r?\n/u);
  const body = rest.join("\n\n");
  const headers = parseHeaders(raw.split(/\r?\n\r?\n/u)[0] ?? "");
  const boundary = boundaryOf(headers);

  if (boundary === null) {
    const part: Part = { body, headers };

    return isHtml(part)
      ? await htmlToText(bodyOf(part))
      : plainText(bodyOf(part));
  }

  const part = readablePart(splitParts(body, boundary));

  if (part === null) {
    return "";
  }

  return isHtml(part)
    ? await htmlToText(bodyOf(part))
    : plainText(bodyOf(part));
}

/**
 * Parses one fetched message into the fields the code reader uses.
 *
 * @param raw The whole RFC822 message.
 * @param uid The message's IMAP UID.
 * @returns The message; a header the mail omits is empty rather than missing.
 */
export async function parseMessage(
  raw: string,
  uid: number,
): Promise<MailMessage> {
  const headers = parseHeaders(raw.split(/\r?\n\r?\n/u)[0] ?? "");

  return {
    date: headers.get("date") ?? null,
    from: decodeEncodedWords(headers.get("from") ?? ""),
    subject: decodeEncodedWords(headers.get("subject") ?? ""),
    text: await messageText(raw),
    uid,
  };
}
