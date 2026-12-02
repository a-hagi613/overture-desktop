import { describe, expect, test } from "bun:test";

import { createServer } from "node:net";

import { z } from "zod";

import {
  ATS_SENDER_DOMAINS,
  extractVerificationCode,
  isAtsSender,
  senderAddressOf,
  senderDomainOf,
} from "../../engine/src/mail/codes.ts";
import {
  ImapAuthError,
  ImapSession,
  imapDate,
} from "../../engine/src/mail/imap/protocol.ts";
import type { ImapTransport } from "../../engine/src/mail/imap/protocol.ts";
import {
  isLoopbackHost,
  openImapTransport,
} from "../../engine/src/mail/imap/transport.ts";
import {
  decodeEncodedWords,
  messageText,
  parseMessage,
} from "../../engine/src/mail/message.ts";
import { createVerificationCodeReader } from "../../engine/src/mail/reader.ts";
import { fakeMailAppPassword, TEST_MAILBOX } from "./fake-credentials.ts";
import type { MailboxCredentials } from "../../engine/src/mail/reader.ts";

/**
 * The §12 mailbox reader: which mail it opens, what it takes out of it, the IMAP conversation, and the polling
 * rules. Everything runs against scripted transports or a loopback socket; no mailbox exists and no real
 * message is involved.
 */

const RAW_MESSAGE = [
  "From: Sample Company <donotreply@myworkdayjobs.com>",
  "Subject: =?UTF-8?B?WW91ciB2ZXJpZmljYXRpb24gY29kZQ==?=",
  "Date: Tue, 1 Dec 2026 10:00:00 +0000",
  "Content-Type: text/plain; charset=utf-8",
  "Content-Transfer-Encoding: quoted-printable",
  "",
  "Your verification code is 481920.=0AIt expires in 10 minutes.",
  "",
].join("\r\n");

/**
 * Runs a promise and hands back the error it rejected with.
 *
 * @param work The promise under test.
 * @returns The rejection value, or null when the promise resolved.
 */
async function rejectionOf(work: Promise<unknown>) {
  try {
    await work;

    return null;
  } catch (error) {
    return error;
  }
}

/**
 * A transport that replays a fixed conversation and records what was written.
 *
 * @param lines The server's lines, in order; a literal's text is one entry.
 * @returns The transport plus what the client wrote and whether it closed the connection.
 */
function scripted(lines: readonly string[]) {
  const pending = [...lines];
  const written: string[] = [];
  let closed = false;

  const transport: ImapTransport = {
    close: async () => {
      closed = true;

      await Promise.resolve();
    },
    readBytes: async (count: number) => {
      const next = pending.shift() ?? "";

      expect(next).toHaveLength(count);

      return await Promise.resolve(next);
    },
    readLine: async () => {
      const next = pending.shift();

      if (next === undefined) {
        throw new Error("the scripted mailbox ran out of lines");
      }

      return await Promise.resolve(next);
    },
    write: async (line: string) => {
      written.push(line);

      await Promise.resolve();
    },
  };

  return {
    isClosed: () => closed,
    transport,
    written,
  };
}

describe("§12 only ATS senders are opened", () => {
  test("recognises a Workday or SuccessFactors sender", () => {
    expect(isAtsSender("Sample Company <donotreply@myworkdayjobs.com>")).toBe(
      true,
    );
    expect(isAtsSender("Workday <noreply@workday.com>")).toBe(true);
    expect(isAtsSender("SAP <careers@mail.sapsf.eu>")).toBe(true);
    expect(isAtsSender("no-reply@ns2cloud.com")).toBe(true);
  });

  test("refuses every other sender, including look-alike domains", () => {
    for (const from of [
      "Someone <friend@example.test>",
      "Workday <noreply@workday.com.evil.test>",
      "Workday <noreply@notworkday.com>",
      "no address here",
    ]) {
      expect(isAtsSender(from)).toBe(false);
    }
  });

  test("reads the address out of a display name", () => {
    expect(
      senderAddressOf("Sample Company <donotreply@myworkdayjobs.com>"),
    ).toBe("donotreply@myworkdayjobs.com");
    expect(senderAddressOf("plain@example.test")).toBe("plain@example.test");
    expect(senderDomainOf("plain@example.test")).toBe("example.test");
    expect(senderDomainOf("no address here")).toBeNull();
  });

  test("keeps the allowlist to the two families' domains", () => {
    expect(ATS_SENDER_DOMAINS).toContain("myworkdayjobs.com");
    expect(ATS_SENDER_DOMAINS).toContain("successfactors.eu");
    expect(
      ATS_SENDER_DOMAINS.every((domain) => !domain.includes("gmail")),
    ).toBe(true);
  });
});

describe("§12 verification code extraction", () => {
  test("reads the six-digit codes both families send", () => {
    expect(extractVerificationCode("Your verification code is 481920")).toEqual(
      {
        kind: "code",
        value: "481920",
      },
    );
    expect(
      extractVerificationCode("Security code: 730155\nDo not share it."),
    ).toEqual({ kind: "code", value: "730155" });
    expect(extractVerificationCode("Your one-time code 902117")).toEqual({
      kind: "code",
      value: "902117",
    });
  });

  test("reads an eight-character code", () => {
    expect(extractVerificationCode("Security code: AB12CD34")).toEqual({
      kind: "code",
      value: "AB12CD34",
    });
  });

  test("reads a verification link when the mail has no code", () => {
    expect(
      extractVerificationCode(
        "Confirm your address: https://sampleco.wd5.myworkdayjobs.com/verify?token=abc123.",
      ),
    ).toEqual({
      kind: "link",
      value: "https://sampleco.wd5.myworkdayjobs.com/verify?token=abc123",
    });
  });

  test("returns nothing for mail that is not a code", () => {
    expect(
      extractVerificationCode("Thank you for applying to Sample Company."),
    ).toBeNull();
    expect(
      extractVerificationCode("Your application 481920 has been received."),
    ).toBeNull();
  });
});

describe("§12 message parsing", () => {
  test("decodes an encoded-word subject and a quoted-printable body", async () => {
    const message = await parseMessage(RAW_MESSAGE, 7);

    expect(message.subject).toBe("Your verification code");
    expect(message.from).toContain("myworkdayjobs.com");
    expect(message.text).toContain("Your verification code is 481920.");
  });

  test("reads a base64 HTML part as text through the parser", async () => {
    const base64 = Buffer.from(
      "<p>Your verification code is <b>550011</b></p>",
    ).toString("base64");

    const raw = [
      "From: careers@successfactors.eu",
      "Subject: Your code",
      'Content-Type: multipart/alternative; boundary="b1"',
      "",
      "--b1",
      "Content-Type: text/html; charset=utf-8",
      "Content-Transfer-Encoding: base64",
      "",
      base64,
      "--b1--",
      "",
    ].join("\r\n");

    expect(await messageText(raw)).toContain(
      "Your verification code is 550011",
    );
    expect(decodeEncodedWords("=?ISO-8859-1?Q?Caf=E9?=")).toBe("Café");
  });

  test("reads only visible text from a hostile HTML body", async () => {
    const raw = [
      "From: careers@successfactors.eu",
      "Subject: Your code",
      "Content-Type: text/html; charset=utf-8",
      "",
      "<html><head><title>t</title><style>p{}</style></head><body>",
      "<p>Your verification code is <b>662211</b></p>",
      '<script >alert("</script >")</script >',
      "<!-- <p>code is 000000</p> -->",
      "<div>Second line &amp; more</p></div>",
      "<STYLE>h{}</STYLE>",
      "</body></html>",
    ].join("\r\n");

    const text = await messageText(raw);

    expect(text).toContain("Your verification code is 662211");
    expect(text).toContain("Second line & more");
    expect(text).not.toContain("alert");
    expect(text).not.toContain("000000");
    expect(text).not.toContain("<");
    expect(extractVerificationCode(text)).toEqual({
      kind: "code",
      value: "662211",
    });
  });
});

describe("§12 IMAP conversation", () => {
  test("logs in, opens INBOX read-only, searches, fetches and logs out", async () => {
    const server = scripted([
      "* OK sample mailbox ready",
      "o1 OK LOGIN completed",
      "* 2 EXISTS",
      "o2 OK [READ-ONLY] EXAMINE completed",
      "* SEARCH 4 7",
      "o3 OK SEARCH completed",
      `* 7 FETCH (UID 7 BODY[] {${String(RAW_MESSAGE.length)}}`,
      RAW_MESSAGE,
      ")",
      "o4 OK FETCH completed",
      "* BYE",
      "o5 OK LOGOUT completed",
    ]);

    const session = await ImapSession.open(server.transport);

    await session.login(TEST_MAILBOX, "fixture-login-secret");
    await session.examineInbox();

    expect(await session.searchSince(new Date("2026-12-01T09:00:00Z"))).toEqual(
      [4, 7],
    );

    expect(
      (await parseMessage(await session.fetchMessage(7), 7)).text,
    ).toContain("481920");

    await session.logout();

    expect(server.written).toEqual([
      String.raw`o1 LOGIN "alex@example.test" "fixture-login-secret"`,
      "o2 EXAMINE INBOX",
      "o3 UID SEARCH SINCE 1-Dec-2026",
      "o4 UID FETCH 7 (BODY.PEEK[])",
      "o5 LOGOUT",
    ]);
    expect(server.isClosed()).toBe(true);
  });

  test("raises an auth error for a refused login, without retrying", async () => {
    const server = scripted([
      "* OK sample mailbox ready",
      "o1 NO [AUTHENTICATIONFAILED] Invalid credentials",
    ]);

    const session = await ImapSession.open(server.transport);

    const failure = await rejectionOf(
      session.login("alex@example.test", "wrong"),
    );

    expect(failure).toBeInstanceOf(ImapAuthError);
    expect(server.written).toHaveLength(1);
  });

  test("formats an IMAP date without a leading zero", () => {
    expect(imapDate(new Date("2026-12-01T23:00:00Z"))).toBe("1-Dec-2026");
    expect(imapDate(new Date("2027-01-09T00:00:00Z"))).toBe("9-Jan-2027");
  });
});

describe("§12 polling rules", () => {
  const credentials: MailboxCredentials = {
    appPassword: fakeMailAppPassword(),
    host: "127.0.0.1",
    port: 9,
    secure: false,
    user: "alex@example.test",
  };

  const otherMail = [
    "* OK ready",
    "o1 OK LOGIN completed",
    "o2 OK EXAMINE completed",
    "* SEARCH 1",
    "o3 OK SEARCH completed",
  ];

  const fetchConversation = (message: string) => [
    ...otherMail,
    `* 1 FETCH (UID 1 BODY[] {${String(message.length)}}`,
    message,
    ")",
    "o4 OK FETCH completed",
    "* BYE",
    "o5 OK LOGOUT completed",
  ];

  const unrelatedMessage = [
    "From: Someone <friend@example.test>",
    "Subject: Hello",
    "",
    "Not a code.",
    "",
  ].join("\r\n");

  const codeMessage = [
    "From: Sample <donotreply@workday.com>",
    "Subject: Your verification code",
    "",
    "The code is 123456.",
    "",
  ].join("\r\n");

  test("waits 15 seconds between polls and returns the code as soon as it lands", async () => {
    const sleeps: number[] = [];
    let polls = 0;

    const reader = createVerificationCodeReader({
      connect: async () => {
        polls += 1;

        const message = polls === 1 ? unrelatedMessage : codeMessage;

        return await ImapSession.open(
          scripted(fetchConversation(message)).transport,
        );
      },
      credentials: () => credentials,
      pollMs: 15_000,
      sleep: async (ms: number) => {
        sleeps.push(ms);

        await Promise.resolve();
      },
    });

    expect(await reader.read(new Date("2026-12-01T09:00:00Z"))).toBe("123456");
    expect(sleeps).toEqual([15_000]);
    expect(polls).toBe(2);
  });

  test("gives up after ten minutes without a code", async () => {
    let clock = 0;
    const sleeps: number[] = [];
    let polls = 0;

    const reader = createVerificationCodeReader({
      connect: async () => {
        polls += 1;

        return await ImapSession.open(
          scripted([
            "* OK ready",
            "o1 OK LOGIN completed",
            "o2 OK EXAMINE completed",
            "* SEARCH ",
            "o3 OK SEARCH completed",
            "* BYE",
            "o4 OK LOGOUT completed",
          ]).transport,
        );
      },
      credentials: () => credentials,
      now: () => clock,
      pollMs: 15_000,
      sleep: async (ms: number) => {
        sleeps.push(ms);
        clock += ms;

        await Promise.resolve();
      },
      waitMs: 600_000,
    });

    expect(await reader.read(new Date("2026-12-01T09:00:00Z"))).toBeNull();
    expect(sleeps).toHaveLength(40);
    expect(polls).toBe(41);
  });

  test("does nothing when no mailbox is connected, and re-raises a refused login", async () => {
    const unconfigured = createVerificationCodeReader({
      connect: async () => {
        await Promise.resolve();

        throw new Error("should not connect");
      },
      credentials: () => null,
    });

    expect(await unconfigured.read(new Date())).toBeNull();

    const refused = createVerificationCodeReader({
      connect: async () =>
        await ImapSession.open(
          scripted([
            "* OK ready",
            "o1 NO [AUTHENTICATIONFAILED] Invalid credentials",
          ]).transport,
        ),
      credentials: () => credentials,
      sleep: async () => {
        await Promise.resolve();
      },
    });

    const failure = await rejectionOf(refused.read(new Date()));

    expect(failure).toBeInstanceOf(ImapAuthError);
  });
});

describe("§16 mailbox transport", () => {
  test("refuses a plaintext connection to anything but the local machine", async () => {
    const failure = await rejectionOf(
      openImapTransport({
        host: "mail.example.test",
        port: 143,
        secure: false,
      }),
    );

    expect(failure).toBeInstanceOf(Error);
    expect(String(failure)).toContain("plaintext");

    expect(isLoopbackHost("127.0.0.1")).toBe(true);
    expect(isLoopbackHost("mail.example.test")).toBe(false);
  });

  test("frames a real loopback conversation, including a literal", async () => {
    const server = createServer((socket) => {
      socket.write("* OK fixture mailbox ready\r\n");
      socket.once("data", () => {
        socket.write(`* 1 FETCH (UID 1 BODY[] {${String(RAW_MESSAGE.length)}}`);
        socket.write(`\r\n${RAW_MESSAGE})\r\n`);
        socket.write("o1 OK FETCH completed\r\n");
      });
    });

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", resolve);
    });

    const address = server.address();

    const port =
      z.object({ port: z.number() }).safeParse(address).data?.port ?? 0;

    try {
      const transport = await openImapTransport({
        host: "127.0.0.1",
        port,
        secure: false,
      });

      expect(await transport.readLine()).toBe("* OK fixture mailbox ready");

      await transport.write("o1 UID FETCH 1 (BODY.PEEK[])");

      expect(await transport.readLine()).toBe(
        `* 1 FETCH (UID 1 BODY[] {${String(RAW_MESSAGE.length)}}`,
      );

      expect(await transport.readBytes(RAW_MESSAGE.length)).toBe(RAW_MESSAGE);

      expect(await transport.readLine()).toBe(")");
      expect(await transport.readLine()).toBe("o1 OK FETCH completed");

      await transport.close();
    } finally {
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      });
    }
  });
});
