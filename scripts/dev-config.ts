/**
 * The pure pieces of `bun run dev` (`scripts/dev.ts`): where the development database and key live, the engine
 * handshake, and the shared shape the Vite dev config uses. Keeping them here lets a unit test prove the paths and
 * the handshake without spawning a server.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** Where the development database and its key live. */
export interface DevPaths {
  directory: string;
  dbPath: string;
  keyPath: string;
}

/** The one input the engine reads on stdin (`engine/src/config.ts`). */
export interface DevHandshakeInput {
  apiToken: string;
  dbKey: string;
  dbPath: string;
  serverOrigin: string;
  uiOrigin: string;
  version: string;
}

/** The JSON object `scripts/dev.ts` writes to the engine's stdin. */
export interface DevHandshake {
  apiToken: string;
  dbKey: string;
  dbPath: string;
  port: number;
  serverOrigin: string;
  shellOrigins: string[];
  version: string;
}

/** The master key is 32 bytes (`engine/src/db/crypto.ts`). */
const MASTER_KEY_BYTES = 32;

/**
 * The development data directory, overridable so a test or a person can put it elsewhere.
 * @param home The user's home directory.
 * @param dataDir `OVERTURE_DEV_DATA_DIR`, or undefined.
 * @returns The directory, database and key paths.
 */
export function resolveDevPaths(
  home: string,
  dataDir: string | undefined,
): DevPaths {
  const directory =
    dataDir === undefined || dataDir.trim() === ""
      ? join(home, ".overture-dev")
      : dataDir.trim();

  return {
    dbPath: join(directory, "overture.sqlite"),
    directory,
    keyPath: join(directory, "db-key"),
  };
}

/**
 * Reads the dev database key, creating a fresh 32-byte base64 key on first run. The key lives beside the database
 * outside the repository, so development data is recoverable across restarts and never enters git.
 * @param keyPath Where the key is stored.
 * @param random A byte source, injected so the test is deterministic.
 * @returns The base64 key.
 */
export function readOrCreateDevKey(
  keyPath: string,
  random: (length: number) => Uint8Array,
): string {
  if (existsSync(keyPath)) {
    const stored = readFileSync(keyPath, "utf8").trim();

    if (stored !== "") {
      return stored;
    }
  }

  mkdirSync(dirname(keyPath), { recursive: true });

  const key = Buffer.from(random(MASTER_KEY_BYTES)).toString("base64");

  writeFileSync(keyPath, key, { mode: 0o600 });

  return key;
}

/**
 * Builds the engine handshake. Port 0 asks the kernel for a free loopback port, so a second dev run never fights the
 * first; the dev script reads the real URL from `engine.ready`.
 * @param input The token, key, paths and origins.
 * @returns The handshake object.
 */
export function devHandshake(input: DevHandshakeInput): DevHandshake {
  return {
    apiToken: input.apiToken,
    dbKey: input.dbKey,
    dbPath: input.dbPath,
    port: 0,
    serverOrigin: input.serverOrigin,
    shellOrigins: [input.uiOrigin],
    version: input.version,
  };
}
