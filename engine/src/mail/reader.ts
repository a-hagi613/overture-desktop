/**
 * The verification-code reader (`docs/SPEC.md` §12).
 *
 * While an application waits on a Workday or SuccessFactors tenant, the tenant mails a code. The executor asks
 * this reader for it, and the reader polls the user's `INBOX` every 15 seconds for up to 10 minutes — read-only,
 * only ATS senders, only the code. A code that never arrives is not an error: the caller shows
 * `needs_you(code_not_found)` and the user pastes the code.
 *
 * Every dependency is injected (clock, sleep, session factory) so the polling rules are testable in
 * milliseconds instead of ten minutes.
 */

import { ImapAuthError } from "./imap/protocol.ts";
import type { ImapSession } from "./imap/protocol.ts";
import { extractVerificationCode, isAtsSender } from "./codes.ts";
import type { VerificationCode } from "./codes.ts";
import { parseMessage } from "./message.ts";

/** Where to connect and as whom. The app password is the one secret here; it is never logged. */
export interface MailboxCredentials {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  appPassword: string;
}

/** §12's polling rules. */
export const CODE_POLL_INTERVAL_MS = 15_000;

export const CODE_WAIT_MS = 600_000;

/** How many of the newest messages one poll opens; a code mail is always among the last few. */
export const CODE_SCAN_LIMIT = 10;

/** The reader the executor calls while it waits for a tenant's code. */
export interface VerificationCodeReader {
  /** The code or verification link sent since `since`, or null when none arrived in time. */
  read: (since: Date) => Promise<string | null>;
  /**
   * The same wait, keeping whether the message carried a code or a link so the account flow can follow only an
   * allowlisted link (`docs/design/workday-sf-accounts.md` §6).
   */
  readVerification: (since: Date) => Promise<VerificationCode | null>;
}

/**
 * One poll: opens the mailbox, reads the newest ATS mail and closes it again.
 *
 * @param credentials Where to connect and as whom.
 * @param connect The session factory.
 * @param since The earliest delivery date to search.
 * @param limit How many of the newest messages to open.
 * @returns The code or link, or null when this poll found none.
 */
async function pollOnce(
  credentials: MailboxCredentials,
  connect: (credentials: MailboxCredentials) => Promise<ImapSession>,
  since: Date,
  limit: number,
): Promise<VerificationCode | null> {
  const session = await connect(credentials);

  try {
    await session.login(credentials.user, credentials.appPassword);
    await session.examineInbox();

    const uids = (await session.searchSince(since)).slice(-limit).toReversed();

    /**
     * Fetches the newest ATS mail one message at a time; IMAP is a line protocol, so one round trip at a
     * time is what the server expects.
     *
     * @param index The position in the newest-first UID list.
     * @returns The code or link, or null when the list holds none.
     */
    const scan = async (index: number): Promise<VerificationCode | null> => {
      const uid = uids[index];

      if (uid === undefined) {
        return null;
      }

      const message = await parseMessage(await session.fetchMessage(uid), uid);

      if (isAtsSender(message.from)) {
        const found = extractVerificationCode(
          `${message.subject}\n${message.text}`,
        );

        if (found !== null) {
          return found;
        }
      }

      return await scan(index + 1);
    };

    return await scan(0);
  } finally {
    await session.logout().catch(() => undefined);
  }
}

/**
 * Builds the reader the executor uses.
 *
 * A transient failure (server unreachable, connection dropped) only loses that poll: the next one tries again.
 * A refused login is different — it will fail every time — so it is raised, and the caller asks the user to fix
 * the mailbox settings instead of waiting ten minutes for a code that cannot arrive.
 *
 * @param dependencies The stored credentials, the session factory and the polling rules.
 * @returns The reader.
 */
export function createVerificationCodeReader(dependencies: {
  credentials: () => MailboxCredentials | null;
  connect: (credentials: MailboxCredentials) => Promise<ImapSession>;
  sleep?: ((ms: number) => Promise<void>) | undefined;
  now?: (() => number) | undefined;
  pollMs?: number | undefined;
  waitMs?: number | undefined;
  scanLimit?: number | undefined;
}): VerificationCodeReader {
  const sleep =
    dependencies.sleep ??
    (async (ms: number) =>
      await new Promise<void>((resolve) => {
        setTimeout(resolve, ms);
      }));

  const now = dependencies.now ?? (() => Date.now());
  const pollMs = dependencies.pollMs ?? CODE_POLL_INTERVAL_MS;
  const waitMs = dependencies.waitMs ?? CODE_WAIT_MS;
  const limit = dependencies.scanLimit ?? CODE_SCAN_LIMIT;

  const readVerification = async (
    since: Date,
  ): Promise<VerificationCode | null> => {
    const credentials = dependencies.credentials();

    if (credentials === null) {
      return null;
    }

    const startedAt = now();

    const attempt = async (): Promise<VerificationCode | null> => {
      let found: VerificationCode | null = null;

      try {
        found = await pollOnce(credentials, dependencies.connect, since, limit);
      } catch (error) {
        if (error instanceof ImapAuthError) {
          throw error;
        }
      }

      if (found !== null) {
        return found;
      }

      if (now() - startedAt + pollMs > waitMs) {
        return null;
      }

      await sleep(pollMs);

      return await attempt();
    };

    return await attempt();
  };

  return {
    read: async (since) => (await readVerification(since))?.value ?? null,
    readVerification,
  };
}
