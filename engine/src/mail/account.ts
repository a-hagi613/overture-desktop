/**
 * The one mailbox the user connects (`docs/SPEC.md` §12, §14.1).
 *
 * One row, one secret: the app password is sealed per value like every other 🔒 column, so the diagnostics
 * bundle, the logs and the events table can never read it. The settings screen shows the host and the address
 * and whether the mailbox is connected — never the password, not even masked.
 *
 * The row keeps exactly the columns §14.1 lists (host, user, app password). The port and TLS follow from the
 * host: Gmail, Outlook and iCloud all take IMAP over TLS on 993, which is the only connection this app opens.
 */

import { eq } from "drizzle-orm";

import { mailAccount } from "@overture/shared/db/desktop-schema";

import type { Vault } from "../db/crypto.ts";
import { parseMailHost } from "./host.ts";
import type { EngineDatabase } from "../db/open.ts";
import type { MailboxCredentials } from "./reader.ts";

/** The single row's id; it is also the AAD the password is sealed under. */
export const MAIL_ACCOUNT_ROW_ID = "mail_account";

/** The host the route validated cannot be parsed, or a row cannot be read. */
export class MailAccountError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MailAccountError";
  }
}

/** What the Settings screen may show: the connection, never the secret. */
export interface MailAccountView {
  configured: boolean;
  host: string | null;
  user: string | null;
}

/** The mailbox store the Settings route and the code reader share. */
export interface MailAccountStore {
  view: () => MailAccountView;
  /** Stores or replaces the mailbox, sealing the app password. */
  save: (input: {
    host: string;
    user: string;
    appPassword: string;
  }) => MailAccountView;
  /** The credentials the reader connects with, or null when no mailbox is configured. */
  credentials: () => MailboxCredentials | null;
  /** Forgets the mailbox and its password. */
  remove: () => boolean;
}

const TABLE = "mail_account";

const NOT_CONFIGURED: MailAccountView = {
  configured: false,
  host: null,
  user: null,
};

/**
 * Builds the mailbox store.
 *
 * @param dependencies The database and the vault.
 * @returns The store.
 */
export function createMailAccountStore(dependencies: {
  database: EngineDatabase;
  vault: Vault;
}): MailAccountStore {
  const { database, vault } = dependencies;

  const row = () =>
    database.db
      .select()
      .from(mailAccount)
      .where(eq(mailAccount.id, MAIL_ACCOUNT_ROW_ID))
      .get();

  return {
    credentials: () => {
      const stored = row();

      if (stored === undefined) {
        return null;
      }

      const parsed = parseMailHost(
        vault.openIfSealed(TABLE, stored.id, stored.host),
      );

      if (parsed === null) {
        return null;
      }

      return {
        appPassword: vault.open(TABLE, stored.id, stored.appPassword),
        host: parsed.host,
        port: parsed.port,
        secure: true,
        user: vault.openIfSealed(TABLE, stored.id, stored.user),
      };
    },
    remove: () => {
      const removed = database.db
        .delete(mailAccount)
        .where(eq(mailAccount.id, MAIL_ACCOUNT_ROW_ID))
        .returning()
        .all();

      return removed.length > 0;
    },
    save: (input) => {
      if (parseMailHost(input.host) === null) {
        throw new MailAccountError(
          "the mailbox host is not a host name with an optional port",
        );
      }

      const values = {
        appPassword: vault.seal(TABLE, MAIL_ACCOUNT_ROW_ID, input.appPassword),
        host: vault.seal(TABLE, MAIL_ACCOUNT_ROW_ID, input.host),
        id: MAIL_ACCOUNT_ROW_ID,
        user: vault.seal(TABLE, MAIL_ACCOUNT_ROW_ID, input.user),
      };

      database.db
        .insert(mailAccount)
        .values(values)
        .onConflictDoUpdate({
          set: {
            appPassword: values.appPassword,
            host: values.host,
            user: values.user,
          },
          target: mailAccount.id,
        })
        .run();

      return { configured: true, host: input.host, user: input.user };
    },
    view: () => {
      const stored = row();

      if (stored === undefined) {
        return NOT_CONFIGURED;
      }

      return {
        configured: true,
        host: vault.openIfSealed(TABLE, stored.id, stored.host),
        user: vault.openIfSealed(TABLE, stored.id, stored.user),
      };
    },
  };
}
