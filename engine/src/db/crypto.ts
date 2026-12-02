/**
 * Per-value encryption and the recovery file (`docs/SPEC.md` §14.1, §16).
 *
 * Every 🔒 column is sealed on its own with AES-256-GCM and a fresh 12-byte nonce. The additional authenticated
 * data is `table:rowId`, so a ciphertext copied from one row (or one table) into another fails to open instead
 * of silently decrypting. Lookup fingerprints are HMAC-SHA256 under the master key, never a plain hash of the
 * value.
 *
 * The master key never appears in a log or a diagnostics bundle. The recovery file is the one deliberate copy:
 * the key encrypted under a passphrase-derived key (scrypt), so losing the OS keychain entry is recoverable.
 */

import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";

import { z } from "zod";

/** The length of the AES-256 key and of the HMAC-SHA256 key. */
export const MASTER_KEY_BYTES = 32;

const NONCE_BYTES = 12;

const TAG_BYTES = 16;

const SEALED_VERSION = "v1";

/** The scrypt cost parameters stored in a recovery file; fixed so an import never trusts a crafted cost. */
export const RECOVERY_SCRYPT_PARAMETERS = {
  n: 16_384,
  r: 8,
  p: 1,
} as const;

const RECOVERY_AAD = "overture-recovery:v1";

/** A key that does not decrypt, or a sealed value that was tampered with or moved to another row. */
export class DecryptionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DecryptionError";
  }
}

/** A recovery file that is malformed, or whose passphrase does not match. */
export class RecoveryFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RecoveryFileError";
  }
}

/**
 * Creates a fresh 32-byte master key for a new database.
 * @returns The key bytes.
 */
export function generateMasterKey(): Uint8Array {
  return new Uint8Array(randomBytes(MASTER_KEY_BYTES));
}

/**
 * Encodes a master key for the OS keychain or the shell's stdin handshake.
 * @param key The 32 key bytes.
 * @returns The base64 form.
 */
export function encodeMasterKey(key: Uint8Array): string {
  return Buffer.from(key).toString("base64");
}

/**
 * Decodes a master key from the OS keychain or the shell's stdin handshake.
 * @param encoded The base64 form.
 * @returns The 32 key bytes.
 * @throws {DecryptionError} When the value is not a 32-byte base64 key.
 */
export function decodeMasterKey(encoded: string): Uint8Array {
  const decoded = Buffer.from(encoded, "base64");

  if (decoded.byteLength !== MASTER_KEY_BYTES) {
    throw new DecryptionError("the database key is not 32 bytes");
  }

  return new Uint8Array(decoded);
}

function additionalData(table: string, rowId: string): Buffer {
  return Buffer.from(`${table}:${rowId}`, "utf8");
}

/**
 * Seals one column value.
 * @param key The master key.
 * @param table The table the value lives in.
 * @param rowId The primary key of the row the value belongs to.
 * @param plaintext The value to protect.
 * @returns `v1.<nonce>.<ciphertext>.<tag>`, all base64url.
 */
export function sealValue(
  key: Uint8Array,
  table: string,
  rowId: string,
  plaintext: string,
): string {
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);

  cipher.setAAD(additionalData(table, rowId));

  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);

  const tag = cipher.getAuthTag();

  return [
    SEALED_VERSION,
    nonce.toString("base64url"),
    ciphertext.toString("base64url"),
    tag.toString("base64url"),
  ].join(".");
}

/**
 * Opens one sealed column value.
 * @param key The master key.
 * @param table The table the value lives in.
 * @param rowId The primary key of the row the value belongs to.
 * @param sealed The stored `v1.<nonce>.<ciphertext>.<tag>` value.
 * @returns The plaintext.
 * @throws {DecryptionError} When the value is malformed, moved to another row, or tampered with.
 */
export function openValue(
  key: Uint8Array,
  table: string,
  rowId: string,
  sealed: string,
): string {
  const parts = sealed.split(".");

  if (parts.length !== 4 || parts[0] !== SEALED_VERSION) {
    throw new DecryptionError(
      `a ${table}.${rowId} value is not a v1 sealed value`,
    );
  }

  const [, noncePart, ciphertextPart, tagPart] = parts;

  if (
    noncePart === undefined ||
    ciphertextPart === undefined ||
    tagPart === undefined
  ) {
    throw new DecryptionError(`a ${table}.${rowId} value is incomplete`);
  }

  const nonce = Buffer.from(noncePart, "base64url");
  const ciphertext = Buffer.from(ciphertextPart, "base64url");
  const tag = Buffer.from(tagPart, "base64url");

  if (nonce.byteLength !== NONCE_BYTES || tag.byteLength !== TAG_BYTES) {
    throw new DecryptionError(
      `a ${table}.${rowId} value has a wrong nonce or tag`,
    );
  }

  try {
    const decipher = createDecipheriv("aes-256-gcm", key, nonce);

    decipher.setAAD(additionalData(table, rowId));
    decipher.setAuthTag(tag);

    return Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]).toString("utf8");
  } catch (error) {
    throw new DecryptionError(
      `a ${table}.${rowId} value failed authentication: ${String(error)}`,
    );
  }
}

/**
 * Whether a stored value has the sealed `v1.<nonce>.<ciphertext>.<tag>` structure.
 *
 * The backfill and the read-compat path use this, not the stricter validation: a value that starts with the
 * version and has four parts is intended to be sealed, so a damaged one is left for `open` to reject instead of
 * being re-sealed as if it were plaintext.
 * @param stored The value read from SQLite.
 * @returns True when the value has the sealed prefix and four parts.
 */
export function looksSealed(stored: string): boolean {
  return (
    stored.startsWith(`${SEALED_VERSION}.`) && stored.split(".").length === 4
  );
}

/**
 * Whether a stored value is a well-formed sealed value: a 12-byte nonce and a 16-byte tag in base64url.
 * @param stored The value read from SQLite.
 * @returns True for a value `openValue` can attempt to open.
 */
export function isSealedValue(stored: string): boolean {
  if (!looksSealed(stored)) {
    return false;
  }

  const parts = stored.split(".");

  const [, noncePart, ciphertextPart, tagPart] = parts;

  if (
    noncePart === undefined ||
    ciphertextPart === undefined ||
    tagPart === undefined
  ) {
    return false;
  }

  if (
    ![noncePart, ciphertextPart, tagPart].every((part) =>
      /^[A-Za-z0-9_-]*$/u.test(part),
    )
  ) {
    return false;
  }

  return (
    Buffer.from(noncePart, "base64url").byteLength === NONCE_BYTES &&
    Buffer.from(tagPart, "base64url").byteLength === TAG_BYTES
  );
}

/**
 * A lookup fingerprint for a value that must be found without storing it (`questions.text_hmac`).
 * @param key The master key (or a purpose-derived subkey).
 * @param value The value to fingerprint.
 * @returns The HMAC-SHA256 as lowercase hex.
 */
export function lookupFingerprint(key: Uint8Array, value: string): string {
  return createHmac("sha256", key).update(value, "utf8").digest("hex");
}

/**
 * Compares two secret strings without leaking their prefix through timing.
 * @param left The first value.
 * @param right The second value.
 * @returns True only when both are equal.
 */
export function secretsMatch(left: string, right: string): boolean {
  const leftBytes = Buffer.from(left, "utf8");
  const rightBytes = Buffer.from(right, "utf8");

  if (leftBytes.byteLength !== rightBytes.byteLength) {
    return false;
  }

  return timingSafeEqual(leftBytes, rightBytes);
}

/** The recovery file as stored on disk; every field is required so a partial file is refused, not guessed at. */
export const RecoveryFileSchema = z.object({
  version: z.literal(1),
  kdf: z.literal("scrypt"),
  cipher: z.literal("aes-256-gcm"),
  n: z.number().int().positive(),
  r: z.number().int().positive(),
  p: z.number().int().positive(),
  salt: z.string().min(1),
  iv: z.string().min(1),
  ciphertext: z.string().min(1),
  tag: z.string().min(1),
  createdAt: z.iso.datetime({ offset: true }),
});

export type RecoveryFile = z.infer<typeof RecoveryFileSchema>;

/**
 * Encrypts the master key under a user passphrase for Settings → "Export recovery file" (§14.1).
 * @param key The master key.
 * @param passphrase The user's passphrase; it is never stored.
 * @param createdAt The ISO timestamp written into the file.
 * @returns The recovery file, ready to serialise as JSON.
 * @throws {RecoveryFileError} When the passphrase is empty.
 */
export function exportRecoveryFile(
  key: Uint8Array,
  passphrase: string,
  createdAt: string,
): RecoveryFile {
  if (passphrase.length === 0) {
    throw new RecoveryFileError("the recovery passphrase must not be empty");
  }

  if (key.byteLength !== MASTER_KEY_BYTES) {
    throw new RecoveryFileError("the database key is not 32 bytes");
  }

  const salt = randomBytes(16);
  const iv = randomBytes(NONCE_BYTES);

  const derived = scryptSync(passphrase, salt, MASTER_KEY_BYTES, {
    N: RECOVERY_SCRYPT_PARAMETERS.n,
    r: RECOVERY_SCRYPT_PARAMETERS.r,
    p: RECOVERY_SCRYPT_PARAMETERS.p,
    maxmem: 64 * 1024 * 1024,
  });

  const cipher = createCipheriv("aes-256-gcm", derived, iv);

  cipher.setAAD(Buffer.from(RECOVERY_AAD, "utf8"));

  const ciphertext = Buffer.concat([cipher.update(key), cipher.final()]);

  return {
    version: 1,
    kdf: "scrypt",
    cipher: "aes-256-gcm",
    n: RECOVERY_SCRYPT_PARAMETERS.n,
    r: RECOVERY_SCRYPT_PARAMETERS.r,
    p: RECOVERY_SCRYPT_PARAMETERS.p,
    salt: salt.toString("base64url"),
    iv: iv.toString("base64url"),
    ciphertext: ciphertext.toString("base64url"),
    tag: cipher.getAuthTag().toString("base64url"),
    createdAt,
  };
}

/**
 * Recovers the master key from a recovery file and its passphrase.
 * @param file The parsed recovery file.
 * @param passphrase The user's passphrase.
 * @returns The 32 key bytes.
 * @throws {RecoveryFileError} When the file is malformed, the passphrase is wrong, or the key length is wrong.
 */
export function importRecoveryFile(
  file: RecoveryFile,
  passphrase: string,
): Uint8Array {
  const parsed = RecoveryFileSchema.safeParse(file);

  if (!parsed.success) {
    throw new RecoveryFileError("the recovery file is malformed");
  }

  if (passphrase.length === 0) {
    throw new RecoveryFileError("the recovery passphrase must not be empty");
  }

  if (
    parsed.data.n !== RECOVERY_SCRYPT_PARAMETERS.n ||
    parsed.data.r !== RECOVERY_SCRYPT_PARAMETERS.r ||
    parsed.data.p !== RECOVERY_SCRYPT_PARAMETERS.p
  ) {
    throw new RecoveryFileError(
      "the recovery file uses unsupported key-derivation parameters",
    );
  }

  const salt = Buffer.from(parsed.data.salt, "base64url");
  const iv = Buffer.from(parsed.data.iv, "base64url");
  const ciphertext = Buffer.from(parsed.data.ciphertext, "base64url");
  const tag = Buffer.from(parsed.data.tag, "base64url");

  if (iv.byteLength !== NONCE_BYTES || tag.byteLength !== TAG_BYTES) {
    throw new RecoveryFileError("the recovery file has a wrong nonce or tag");
  }

  const derived = scryptSync(passphrase, salt, MASTER_KEY_BYTES, {
    N: parsed.data.n,
    r: parsed.data.r,
    p: parsed.data.p,
    maxmem: 64 * 1024 * 1024,
  });

  try {
    const decipher = createDecipheriv("aes-256-gcm", derived, iv);

    decipher.setAAD(Buffer.from(RECOVERY_AAD, "utf8"));
    decipher.setAuthTag(tag);

    const key = Buffer.concat([decipher.update(ciphertext), decipher.final()]);

    if (key.byteLength !== MASTER_KEY_BYTES) {
      throw new RecoveryFileError("the recovered database key is not 32 bytes");
    }

    return new Uint8Array(key);
  } catch (error) {
    if (error instanceof RecoveryFileError) {
      throw error;
    }

    throw new RecoveryFileError(
      `the recovery file did not open: wrong passphrase or damaged file (${String(error)})`,
    );
  }
}

/** A small, typed facade over the master key so repositories never handle raw bytes. */
export interface Vault {
  /** The master key's HMAC subkey, used by `lookupFingerprint`. */
  fingerprint: (value: string) => string;
  /** Seals a value for one row. */
  seal: (table: string, rowId: string, plaintext: string) => string;
  /** Opens a value for one row. */
  open: (table: string, rowId: string, sealed: string) => string;
  /**
   * Opens a value, accepting a plaintext row the one-time backfill has not sealed yet.
   *
   * A value with the sealed shape is always opened; only a value that is not sealed is returned as-is.
   */
  openIfSealed: (table: string, rowId: string, stored: string) => string;
}

/**
 * Builds the vault every repository shares.
 * @param key The 32-byte master key.
 * @returns The seal/open/fingerprint facade.
 */
export function createVault(key: Uint8Array): Vault {
  const hmacKey = createHmac("sha256", key)
    .update("overture-lookup-fingerprint:v1")
    .digest();

  return {
    fingerprint: (value) => lookupFingerprint(hmacKey, value),
    seal: (table, rowId, plaintext) => sealValue(key, table, rowId, plaintext),
    open: (table, rowId, sealed) => openValue(key, table, rowId, sealed),
    openIfSealed: (table, rowId, stored) =>
      looksSealed(stored) ? openValue(key, table, rowId, stored) : stored,
  };
}
