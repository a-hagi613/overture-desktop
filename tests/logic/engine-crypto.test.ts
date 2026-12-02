import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";

import {
  createVault,
  decodeMasterKey,
  DecryptionError,
  encodeMasterKey,
  exportRecoveryFile,
  generateMasterKey,
  importRecoveryFile,
  lookupFingerprint,
  openValue,
  RecoveryFileError,
  sealValue,
} from "../../engine/src/db/crypto.ts";
import { ENCRYPTED_COLUMNS } from "@overture/shared/db/desktop-schema";

describe("§14.1 per-value AES-256-GCM", () => {
  test("round-trips a value sealed under its table and row id", () => {
    const key = generateMasterKey();
    const sealed = sealValue(key, "facts", "legal_name", "Ada Lovelace");

    expect(sealed.startsWith("v1.")).toBe(true);
    expect(sealed).not.toContain("Ada Lovelace");
    expect(openValue(key, "facts", "legal_name", sealed)).toBe("Ada Lovelace");
  });

  test("uses a fresh 12-byte nonce for every value", () => {
    const key = generateMasterKey();
    const first = sealValue(key, "facts", "email", "ada@example.test");
    const second = sealValue(key, "facts", "email", "ada@example.test");

    expect(first).not.toBe(second);
  });

  test("fails when a ciphertext is moved to another row", () => {
    const key = generateMasterKey();
    const sealed = sealValue(key, "facts", "legal_name", "Ada Lovelace");

    expect(() => openValue(key, "facts", "phone", sealed)).toThrow(
      DecryptionError,
    );
    expect(() =>
      openValue(key, "application_answers", "legal_name", sealed),
    ).toThrow(DecryptionError);
  });

  test("fails when the ciphertext is tampered with", () => {
    const key = generateMasterKey();
    const sealed = sealValue(key, "facts", "legal_name", "Ada Lovelace");
    const parts = sealed.split(".");
    const ciphertext = parts[2] ?? "";
    parts[2] = `${ciphertext.slice(0, -2)}${ciphertext.endsWith("AA") ? "BB" : "AA"}`;

    expect(() =>
      openValue(key, "facts", "legal_name", parts.join(".")),
    ).toThrow(DecryptionError);
  });
});

describe("§14.1 every encrypted column", () => {
  test("seals and opens each column in ENCRYPTED_COLUMNS with its row id as AAD", () => {
    const key = generateMasterKey();

    for (const column of ENCRYPTED_COLUMNS) {
      const sealed = sealValue(key, column.table, "row_1", "a personal value");

      expect(openValue(key, column.table, "row_1", sealed)).toBe(
        "a personal value",
      );
      expect(() => openValue(key, column.table, "row_2", sealed)).toThrow(
        DecryptionError,
      );
    }
  });
});

describe("§14.1 lookup fingerprints", () => {
  test("uses HMAC-SHA256 rather than a plain hash of the value", () => {
    const key = generateMasterKey();
    const value = "What is your notice period?";
    const fingerprint = lookupFingerprint(key, value);

    expect(fingerprint).toHaveLength(64);
    expect(fingerprint).toBe(lookupFingerprint(key, value));
    expect(fingerprint).not.toBe(
      createHash("sha256").update(value).digest("hex"),
    );
    expect(fingerprint).not.toBe(lookupFingerprint(generateMasterKey(), value));
  });

  test("the vault fingerprints through a derived subkey", () => {
    const vault = createVault(generateMasterKey());
    const fingerprint = vault.fingerprint("same question");

    expect(fingerprint).toBe(vault.fingerprint("same question"));
    expect(fingerprint).not.toBe(vault.fingerprint("another question"));
  });
});

describe("§14.1 master key encoding", () => {
  test("round-trips a 32-byte key and refuses a short one", () => {
    const key = generateMasterKey();
    const encoded = encodeMasterKey(key);

    expect(decodeMasterKey(encoded)).toEqual(key);
    expect(() => decodeMasterKey("short")).toThrow(DecryptionError);
  });
});

describe("§14.1 recovery file", () => {
  test("round-trips the master key under a passphrase", () => {
    const key = generateMasterKey();

    const file = exportRecoveryFile(
      key,
      "correct horse battery staple",
      "2026-12-01T10:00:00.000Z",
    );

    const recovered = importRecoveryFile(file, "correct horse battery staple");

    expect(recovered).toEqual(key);
    expect(JSON.stringify(file)).not.toContain(encodeMasterKey(key));
    expect(file.kdf).toBe("scrypt");
    expect(file.cipher).toBe("aes-256-gcm");
  });

  test("rejects a wrong passphrase", () => {
    const key = generateMasterKey();

    const file = exportRecoveryFile(
      key,
      "right passphrase",
      "2026-12-01T10:00:00.000Z",
    );

    expect(() => importRecoveryFile(file, "wrong passphrase")).toThrow(
      RecoveryFileError,
    );
  });

  test("refuses crafted key-derivation parameters", () => {
    const key = generateMasterKey();

    const file = exportRecoveryFile(
      key,
      "passphrase",
      "2026-12-01T10:00:00.000Z",
    );

    expect(() => importRecoveryFile({ ...file, n: 2 }, "passphrase")).toThrow(
      RecoveryFileError,
    );
  });

  test("rejects an empty passphrase and a malformed file", () => {
    const key = generateMasterKey();

    expect(() =>
      exportRecoveryFile(key, "", "2026-12-01T10:00:00.000Z"),
    ).toThrow(RecoveryFileError);

    const file = exportRecoveryFile(
      key,
      "passphrase",
      "2026-12-01T10:00:00.000Z",
    );

    expect(() =>
      importRecoveryFile({ ...file, salt: "" }, "passphrase"),
    ).toThrow(RecoveryFileError);
  });
});
