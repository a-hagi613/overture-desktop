/**
 * The one-time plaintext backfill for the locked personal-data columns (`docs/SPEC.md` §14.1, §16).
 *
 * Three tables are marked 🔒 but shipped with a few plaintext columns: the mailbox's host and address, the ATS
 * tenant account's email, and the uploaded resume's file name. New writes seal them; this pass seals any row an
 * earlier build wrote. It is idempotent (a sealed value is skipped) and runs inside one SQLite transaction, so a
 * crash leaves the database exactly as it was.
 *
 * Recovery mode is skipped: the shell starts the engine with a temporary key when the OS keychain lost the real
 * one, and sealing a user's rows under that temporary key would make them unreadable after the recovery import.
 */

import { eq } from "drizzle-orm";

import {
  atsAccounts,
  mailAccount,
  userResumes,
} from "@overture/shared/db/desktop-schema";

import { looksSealed } from "./crypto.ts";
import type { Vault } from "./crypto.ts";
import type { EngineDatabase } from "./open.ts";

/** What the backfill changed. */
export interface PersonalDataBackfillResult {
  /** How many rows had at least one plaintext column sealed. */
  rows: number;
}

/**
 * Seals every plaintext value in the locked personal-data columns.
 * @param dependencies The database and the master-key facade.
 * @param options `recoveryMode` skips the pass because the current key is not the user's real one.
 * @returns The number of rows changed.
 */
export function sealPlaintextPersonalData(
  dependencies: { database: EngineDatabase; vault: Vault },
  options: { recoveryMode?: boolean | undefined } = {},
): PersonalDataBackfillResult {
  if (options.recoveryMode === true) {
    return { rows: 0 };
  }

  const { database, vault } = dependencies;
  let rows = 0;

  database.sqlite.transaction(() => {
    for (const row of database.db.select().from(mailAccount).all()) {
      const changes: Partial<typeof mailAccount.$inferInsert> = {};

      if (!looksSealed(row.host)) {
        changes.host = vault.seal("mail_account", row.id, row.host);
      }

      if (!looksSealed(row.user)) {
        changes.user = vault.seal("mail_account", row.id, row.user);
      }

      if (Object.keys(changes).length > 0) {
        database.db
          .update(mailAccount)
          .set(changes)
          .where(eq(mailAccount.id, row.id))
          .run();
        rows += 1;
      }
    }

    for (const row of database.db.select().from(atsAccounts).all()) {
      if (looksSealed(row.email)) {
        continue;
      }

      database.db
        .update(atsAccounts)
        .set({ email: vault.seal("ats_accounts", row.id, row.email) })
        .where(eq(atsAccounts.id, row.id))
        .run();
      rows += 1;
    }

    for (const row of database.db.select().from(userResumes).all()) {
      if (looksSealed(row.filename)) {
        continue;
      }

      database.db
        .update(userResumes)
        .set({ filename: vault.seal("user_resumes", row.id, row.filename) })
        .where(eq(userResumes.id, row.id))
        .run();
      rows += 1;
    }
  })();

  return { rows };
}
