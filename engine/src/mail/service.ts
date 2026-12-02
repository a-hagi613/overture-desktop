/**
 * The mail seam the engine scheduler calls (`docs/SPEC.md` §12, `engine/src/core/services.ts`).
 *
 * The seam only knows "give me the code that arrived since this moment". This module wires it to the stored
 * mailbox and the IMAP reader, so P2's service set never imports IMAP, and a future change to the reader does
 * not reach the core loop.
 */

import type { MailService } from "../core/services.ts";
import { ImapSession } from "./imap/protocol.ts";
import { openImapTransport } from "./imap/transport.ts";
import { createVerificationCodeReader } from "./reader.ts";
import type { MailboxCredentials, VerificationCodeReader } from "./reader.ts";
import type { MailAccountStore } from "./account.ts";

/** Everything the service needs; the mailbox store is the only secret holder. */
export interface MailServiceDependencies {
  account: Pick<MailAccountStore, "credentials">;
  /** The session factory; production opens TLS, tests pass a scripted conversation. */
  connect?:
    ((credentials: MailboxCredentials) => Promise<ImapSession>) | undefined;
  sleep?: ((ms: number) => Promise<void>) | undefined;
  now?: (() => number) | undefined;
  pollMs?: number | undefined;
  waitMs?: number | undefined;
}

/**
 * Opens one mailbox connection: TLS to the configured host and port.
 *
 * @param credentials Where to connect and as whom.
 * @returns The connected session, before any command.
 */
export async function openMailboxSession(
  credentials: MailboxCredentials,
): Promise<ImapSession> {
  return await ImapSession.open(
    await openImapTransport({
      host: credentials.host,
      port: credentials.port,
      secure: credentials.secure,
    }),
  );
}

/**
 * Builds the mail service.
 *
 * @param dependencies The mailbox store and the optional reader seams.
 * @returns The service the scheduler's `mail` seam expects.
 */
export function createMailService(
  dependencies: MailServiceDependencies,
): MailService {
  const reader: VerificationCodeReader = createVerificationCodeReader({
    connect: dependencies.connect ?? openMailboxSession,
    credentials: () => dependencies.account.credentials(),
    now: dependencies.now,
    pollMs: dependencies.pollMs,
    sleep: dependencies.sleep,
    waitMs: dependencies.waitMs,
  });

  return {
    readCode: async (since) => await reader.read(since),
    readVerification: async (since) => await reader.readVerification(since),
  };
}
