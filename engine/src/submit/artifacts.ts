/**
 * Encrypted artefacts: the screenshots a dossier links (`docs/SPEC.md` §10.7, §14.1, §17).
 *
 * An artefact is written as one AES-256-GCM sealed text file under the database folder, and its row records the
 * relative path and the plaintext byte count. The file never leaves the desktop, the diagnostics bundle includes
 * it only when the person ticks "screenshots", and the row itself carries no answer value.
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";

import { artifacts } from "@overture/shared/db/desktop-schema";

import type { Vault } from "../db/crypto.ts";
import type { EngineDatabase } from "../db/open.ts";

/** One saved artefact. */
export interface SavedArtifact {
  id: string;
  kind: string;
  path: string;
  bytes: number;
}

/** The artefact writer the executor uses. */
export interface ArtifactWriter {
  save: (input: {
    applicationId: string;
    kind: "screenshot" | "confirmation" | "trace";
    bytes: Uint8Array;
  }) => SavedArtifact;
}

/** Where artefacts live and how they are sealed. */
export interface ArtifactStoreOptions {
  database: EngineDatabase;
  vault: Vault;
  /** The folder that holds sealed artefacts; defaults to `artifacts` beside the database file. */
  directory?: string;
}

const ARTIFACT_TABLE = "artifacts";

/**
 * Builds the artefact writer.
 * @param options The database, vault and folder.
 * @returns The writer.
 */
export function createArtifactStore(
  options: ArtifactStoreOptions,
): ArtifactWriter {
  const directory =
    options.directory ?? join(dirname(options.database.path), "artifacts");

  return {
    save: ({ applicationId, kind, bytes }) => {
      const id = randomUUID();
      const folder = join(directory, applicationId);

      mkdirSync(folder, { recursive: true });

      const relative = join(applicationId, `${id}.enc`);
      const absolute = resolve(directory, relative);

      const sealed = options.vault.seal(
        ARTIFACT_TABLE,
        id,
        Buffer.from(bytes).toString("base64"),
      );

      writeFileSync(absolute, sealed, { encoding: "utf8", mode: 0o600 });

      options.database.db
        .insert(artifacts)
        .values({
          applicationId,
          bytes: bytes.byteLength,
          id,
          kind,
          path: relative,
        })
        .run();

      return { bytes: bytes.byteLength, id, kind, path: relative };
    },
  };
}

/**
 * Reads back a sealed artefact.
 * @param options The database, vault and folder.
 * @param artifactId The artefact row.
 * @returns The plaintext bytes, or null when the row or file is missing.
 */
export function readArtifact(
  options: ArtifactStoreOptions,
  artifactId: string,
): Uint8Array | null {
  const row = options.database.db
    .select()
    .from(artifacts)
    .where(eq(artifacts.id, artifactId))
    .get();

  if (row === undefined) {
    return null;
  }

  const directory =
    options.directory ?? join(dirname(options.database.path), "artifacts");

  try {
    const sealed = readFileSync(resolve(directory, row.path), "utf8");
    const base64 = options.vault.open(ARTIFACT_TABLE, row.id, sealed);

    return new Uint8Array(Buffer.from(base64, "base64"));
  } catch {
    return null;
  }
}
