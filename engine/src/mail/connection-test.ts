/**
 * The "check this mailbox" step of the setup screen (`docs/SPEC.md` §12).
 *
 * It opens the mailbox, signs in, opens `INBOX` read-only and signs out, with a short timeout, and answers in
 * plain English. The server's own reply is never passed through: an IMAP banner or an error code can name the
 * provider's internals and reads like noise to a person.
 */

import { ImapAuthError } from "./imap/protocol.ts";
import type { ImapSession } from "./imap/protocol.ts";
import type { MailboxCredentials } from "./reader.ts";

/** What the setup screen shows after a check. */
export interface MailTestResult {
  ok: boolean;
  /** One sentence a person can act on. */
  reason: string;
}

/** The check is a person waiting at a screen, so it does not get the ten-minute poll budget. */
export const MAIL_TEST_TIMEOUT_MS = 10_000;

const TIMED_OUT: MailTestResult = {
  ok: false,
  reason:
    "The mail server did not answer in time. Check the host name and your connection.",
};

const UNREACHABLE: MailTestResult = {
  ok: false,
  reason:
    "Could not reach the mail server. Check the host name and your connection.",
};

const REJECTED: MailTestResult = {
  ok: false,
  reason:
    "That address or app password was not accepted. Use an app password, not your normal password.",
};

/**
 * Checks one mailbox.
 *
 * @param dependencies The credentials, the session factory and an optional timeout.
 * @returns `ok` with a short confirmation, or `ok: false` with one actionable sentence.
 */
export async function testMailboxConnection(dependencies: {
  credentials: MailboxCredentials;
  connect: (credentials: MailboxCredentials) => Promise<ImapSession>;
  timeoutMs?: number | undefined;
}): Promise<MailTestResult> {
  const timeoutMs = dependencies.timeoutMs ?? MAIL_TEST_TIMEOUT_MS;

  const attempt = async (): Promise<MailTestResult> => {
    let session: ImapSession | null = null;

    try {
      session = await dependencies.connect(dependencies.credentials);
      await session.login(
        dependencies.credentials.user,
        dependencies.credentials.appPassword,
      );
      await session.examineInbox();

      return {
        ok: true,
        reason: `Connected to ${dependencies.credentials.host} and opened the inbox.`,
      };
    } catch (error) {
      return error instanceof ImapAuthError ? REJECTED : UNREACHABLE;
    } finally {
      await session?.logout().catch(() => undefined);
    }
  };

  let timer: ReturnType<typeof setTimeout> | undefined;

  const timeout = new Promise<MailTestResult>((resolve) => {
    timer = setTimeout(resolve, timeoutMs, TIMED_OUT);
  });

  try {
    return await Promise.race([attempt(), timeout]);
  } finally {
    clearTimeout(timer);
  }
}
