/**
 * The desktop's relay pairing, kept across restarts (`docs/SPEC.md` §13, §16). The relay key's raw bytes are sealed
 * with the database key, the same way the device token is, so a copied database file reveals neither the key nor the
 * relay id. A record that will not open or does not match the shape reads as no pairing and is deleted, never guessed at.
 */

import { eq } from "drizzle-orm";
import { z } from "zod";

import { settings } from "@overture/shared/db/desktop-schema";

import type { Vault } from "../db/crypto.ts";
import type { EngineDatabase } from "../db/open.ts";

/** The settings row the sealed pairing lives in. */
export const RELAY_PAIRING_SETTING_KEY = "relay.pairing";

/** What is stored: the relay id and the relay key's raw bytes, base64url. */
export interface StoredRelayPairing {
  relayId: string;
  keyRaw: string;
}

/** Where the relay pairing lives. */
export interface RelayPairingStore {
  load: () => StoredRelayPairing | null;
  save: (pairing: StoredRelayPairing) => void;
  clear: () => void;
}

const StoredRelayPairingSchema = z.object({
  relayId: z.string().min(1),
  keyRaw: z.string().min(1),
});

/**
 * Builds the store that seals the pairing with the database key.
 * @param dependencies The database and the vault.
 * @returns The store.
 */
export function createEncryptedRelayPairingStore(dependencies: {
  database: EngineDatabase;
  vault: Vault;
}): RelayPairingStore {
  return {
    clear: () => {
      dependencies.database.db
        .delete(settings)
        .where(eq(settings.key, RELAY_PAIRING_SETTING_KEY))
        .run();
    },
    load: () => {
      const row = dependencies.database.db
        .select()
        .from(settings)
        .where(eq(settings.key, RELAY_PAIRING_SETTING_KEY))
        .get();

      if (row === undefined) {
        return null;
      }

      try {
        const plaintext = dependencies.vault.open(
          "settings",
          RELAY_PAIRING_SETTING_KEY,
          row.value,
        );

        const parsed = StoredRelayPairingSchema.safeParse(
          JSON.parse(plaintext),
        );

        if (parsed.success) {
          return parsed.data;
        }
      } catch {
        // Sealed under another key or damaged: fall through and clear it, so it is not guessed at or left behind.
      }

      dependencies.database.db
        .delete(settings)
        .where(eq(settings.key, RELAY_PAIRING_SETTING_KEY))
        .run();

      return null;
    },
    save: (pairing: StoredRelayPairing) => {
      const value = dependencies.vault.seal(
        "settings",
        RELAY_PAIRING_SETTING_KEY,
        JSON.stringify(pairing),
      );

      const updatedAt = new Date().toISOString();

      dependencies.database.db
        .insert(settings)
        .values({ key: RELAY_PAIRING_SETTING_KEY, value, updatedAt })
        .onConflictDoUpdate({ target: settings.key, set: { value, updatedAt } })
        .run();
    },
  };
}
