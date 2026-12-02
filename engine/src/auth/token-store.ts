/**
 * The desktop device token store (`docs/SPEC.md` §11.1).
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

/** Where the device token is kept. */
export interface TokenStore {
  get: () => string | null;
  set: (token: string) => void;
  clear: () => void;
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
  return {
    clear: () => {
      dependencies.database.db
        .delete(settings)
        .where(eq(settings.key, DEVICE_TOKEN_SETTING_KEY))
        .run();
    },
    get: () => {
      const row = dependencies.database.db
        .select()
        .from(settings)
        .where(eq(settings.key, DEVICE_TOKEN_SETTING_KEY))
        .get();

      if (row === undefined) {
        return null;
      }

      try {
        return dependencies.vault.open(
          "settings",
          DEVICE_TOKEN_SETTING_KEY,
          row.value,
        );
      } catch {
        // A token sealed under another key is unreadable, never guessed: treat it as signed out.
        return null;
      }
    },
    set: (token: string) => {
      const value = dependencies.vault.seal(
        "settings",
        DEVICE_TOKEN_SETTING_KEY,
        token,
      );

      dependencies.database.db
        .insert(settings)
        .values({
          key: DEVICE_TOKEN_SETTING_KEY,
          updatedAt: dependencies.clock.now().toISOString(),
          value,
        })
        .onConflictDoUpdate({
          set: {
            updatedAt: dependencies.clock.now().toISOString(),
            value,
          },
          target: settings.key,
        })
        .run();
    },
  };
}
