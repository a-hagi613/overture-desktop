import { afterAll, describe, expect, test } from "bun:test";

import { createEncryptedRelayPairingStore } from "@overture/engine/relay/pairing-store";
import {
  pairingHolder,
  persistRelayPairing,
  restoreRelayPairing,
} from "@overture/engine/relay/relay-wiring";
import {
  deriveRelayKey,
  generatePhoneKeyPair,
  openRelayEnvelope,
  sealRelayEnvelope,
} from "@overture/shared/phone-crypto";
import { generatePairingSecret } from "@overture/shared/pairing";
import { toBase64Url } from "@overture/shared/base64url";
import { createHarness } from "./engine-fixtures.ts";
import type { EngineHarness } from "./engine-fixtures.ts";

const harnesses: EngineHarness[] = [];

afterAll(() => {
  for (const harness of harnesses) {
    harness.database.close();
  }
});

/**
 * A fresh engine database and the relay pairing store built on it.
 * @returns The store and the harness it sits on.
 */
function storeOnFreshDatabase() {
  const harness = createHarness();
  harnesses.push(harness);

  return {
    store: createEncryptedRelayPairingStore({
      database: harness.database,
      vault: harness.vault,
    }),
    harness,
  };
}

describe("§13 the relay pairing survives a restart, sealed with the database key", () => {
  test("a saved pairing loads back unchanged, and clearing it leaves nothing behind", () => {
    const { store } = storeOnFreshDatabase();

    store.save({ relayId: "relay_store_1", keyRaw: "AAAA" });

    expect(store.load()).toEqual({ relayId: "relay_store_1", keyRaw: "AAAA" });

    store.clear();

    expect(store.load()).toBeNull();
  });

  test("the stored value is sealed: the relay key bytes never appear in the database row", () => {
    const { store, harness } = storeOnFreshDatabase();

    const secretKeyRaw = toBase64Url(
      crypto.getRandomValues(new Uint8Array(32)),
    );

    store.save({ relayId: "relay_store_2", keyRaw: secretKeyRaw });

    const rows = harness.database.sqlite
      .query<{ value: string }, [string]>(
        "SELECT value FROM settings WHERE key = ?",
      )
      .all("relay.pairing");

    expect(rows.length).toBe(1);
    expect(rows[0]?.value).not.toContain(secretKeyRaw);
    expect(rows[0]?.value).not.toContain("relay_store_2");
  });

  test("a record that does not open or does not match the shape is cleared, not left behind", () => {
    const { store, harness } = storeOnFreshDatabase();

    harness.database.sqlite
      .query("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)")
      .run(
        "relay.pairing",
        "not-sealed-by-this-vault",
        "2026-12-03T00:00:00.000Z",
      );

    expect(store.load()).toBeNull();

    const rows = harness.database.sqlite
      .query("SELECT key FROM settings WHERE key = ?")
      .all("relay.pairing");

    expect(rows).toEqual([]);
  });
});

describe("§13 a completed pairing is restored after a restart and cleared on sign-out", () => {
  test("persist, restart, restore: the restored key still opens the phone's frames", async () => {
    const { store } = storeOnFreshDatabase();
    const desktop = await generatePhoneKeyPair();
    const phone = await generatePhoneKeyPair();
    const secret = generatePairingSecret();

    const key = await deriveRelayKey(
      desktop.privateKey,
      phone.publicKey,
      "relay_restart_1",
      secret,
      { extractable: true },
    );

    const phoneKey = await deriveRelayKey(
      phone.privateKey,
      desktop.publicKey,
      "relay_restart_1",
      secret,
    );

    await persistRelayPairing(store, pairingHolder(), {
      relayId: "relay_restart_1",
      key,
    });

    const afterRestart = pairingHolder();
    await restoreRelayPairing(store, afterRestart);
    const restored = afterRestart.current();

    expect(restored?.relayId).toBe("relay_restart_1");

    if (restored === null) {
      throw new Error("the pairing was not restored");
    }

    const sealed = await sealRelayEnvelope(
      restored.key,
      {
        sender: "desktop",
        relayId: "relay_restart_1",
        id: "after-restart",
        kind: "response",
        counter: 1,
      },
      { status: 200, body: "{}" },
    );

    expect((await openRelayEnvelope(phoneKey, sealed, 0, "desktop")).ok).toBe(
      true,
    );
  });

  test("a stored pairing that cannot be restored is cleared rather than used", async () => {
    const { store } = storeOnFreshDatabase();
    store.save({ relayId: "relay_bad", keyRaw: "AAAA" });
    const holder = pairingHolder();

    await restoreRelayPairing(store, holder);

    expect(holder.current()).toBeNull();
    expect(store.load()).toBeNull();
  });
});
