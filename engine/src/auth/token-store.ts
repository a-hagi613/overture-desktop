/**
 * The desktop device token store (`docs/SPEC.md` §11.1).
 *
 * Beside the token it keeps the last account answer the server gave for it, so an unreachable server does not look
 * like a sign-out. The two live and die together: clearing the token or storing a new one forgets the answer.
 *
 * The token is one value sealed with the database key, which itself lives in the OS keychain. Losing the
 * keychain therefore means signing in again, exactly as §11.1 describes; keeping the interface small leaves room
 * for a later keychain-backed store without touching the sign-in flow.
 */

import { eq } from "drizzle-orm";

import { settings } from "@overture/shared/db/desktop-schema";

import type { Clock } from "../core/clock.ts";
import type { Vault } from "../db/crypto.ts";
import type { EngineDatabase } from "../db/open.ts";

/** The settings row the sealed token lives in. */
export const DEVICE_TOKEN_SETTING_KEY = "auth.deviceToken";

/** The settings row the sealed last account answer lives in. */
export const ACCOUNT_SETTING_KEY = "auth.account";

/** Where the device token is kept. */
export interface TokenStore {
  get: () => string | null;
  set: (token: string) => void;
  clear: () => void;
  /** The last account answer for this token, as text; for display only, never a grant of anything. */
  getAccount: () => string | null;
  setAccount: (account: string) => void;
}

/** What the encrypted store needs. */
export interface EncryptedTokenStoreDependencies {
  database: EngineDatabase;
  vault: Vault;
  clock: Clock;
}

/**
 * Builds the store that seals the token with the database key.
 * @param dependencies The database, vault and clock.
 * @returns The store the sign-in service reads and writes.
 */
export function createEncryptedTokenStore(
  dependencies: EncryptedTokenStoreDependencies,
): TokenStore {
  function remove(key: string): void {
    dependencies.database.db
      .delete(settings)
      .where(eq(settings.key, key))
      .run();
  }

  function read(key: string): string | null {
    const row = dependencies.database.db
      .select()
      .from(settings)
      .where(eq(settings.key, key))
      .get();

    if (row === undefined) {
      return null;
    }

    try {
      return dependencies.vault.open("settings", key, row.value);
    } catch {
      // A value sealed under another key is unreadable, never guessed: treat it as absent.
      return null;
    }
  }

  function write(key: string, plain: string): void {
    const value = dependencies.vault.seal("settings", key, plain);
    const updatedAt = dependencies.clock.now().toISOString();

    dependencies.database.db
      .insert(settings)
      .values({ key, updatedAt, value })
      .onConflictDoUpdate({
        set: { updatedAt, value },
        target: settings.key,
      })
      .run();
  }

  return {
    clear: () => {
      remove(DEVICE_TOKEN_SETTING_KEY);
      remove(ACCOUNT_SETTING_KEY);
    },
    get: () => read(DEVICE_TOKEN_SETTING_KEY),
    getAccount: () => read(ACCOUNT_SETTING_KEY),
    set: (token: string) => {
      // A new token may belong to someone else, so the old answer goes before the new token is written.
      remove(ACCOUNT_SETTING_KEY);
      write(DEVICE_TOKEN_SETTING_KEY, token);
    },
    setAccount: (account: string) => {
      write(ACCOUNT_SETTING_KEY, account);
    },
  };
}
