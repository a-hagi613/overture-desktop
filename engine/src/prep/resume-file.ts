/**
 * The uploaded resume's bytes, kept for the one place that needs the file itself (`docs/SPEC.md` §7.0 step 2,
 * §10.2, §10.7).
 *
 * Preparation reads the extracted text and lines from `user_resumes`; submitting must upload the actual PDF.
 * The bytes live under one sealed `settings` row, like the device token, so no schema change is needed and the
 * file never leaves the desktop. The value is a small JSON envelope `{filename, base64}` sealed with the
 * database key; a missing or unreadable row means "no resume", never a guessed one.
 */

import { eq } from "drizzle-orm";
import { z } from "zod";

import { settings } from "@overture/shared/db/desktop-schema";

import type { Clock } from "../core/clock.ts";
import type { Vault } from "../db/crypto.ts";
import type { EngineDatabase } from "../db/open.ts";

/** The settings row the sealed resume file lives in. */
export const RESUME_FILE_SETTING_KEY = "resume.file";

const EnvelopeSchema = z.object({
  filename: z.string().min(1).max(255),
  base64: z.string().min(1),
});

/** One stored resume file, decrypted. */
export interface StoredResumeFile {
  filename: string;
  bytes: Uint8Array;
}

/** What the resume-file store needs. */
export interface ResumeFileDependencies {
  database: EngineDatabase;
  vault: Vault;
  clock: Clock;
}

/**
 * Remembers the uploaded file beside the extracted text.
 * @param dependencies The database, vault and clock.
 * @param file The file name and bytes.
 */
export function storeResumeFile(
  dependencies: ResumeFileDependencies,
  file: StoredResumeFile,
): void {
  const value = dependencies.vault.seal(
    "settings",
    RESUME_FILE_SETTING_KEY,
    JSON.stringify({
      base64: Buffer.from(file.bytes).toString("base64"),
      filename: file.filename,
    }),
  );

  dependencies.database.db
    .insert(settings)
    .values({
      key: RESUME_FILE_SETTING_KEY,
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
}

/**
 * Reads the uploaded resume file.
 * @param dependencies The database and vault.
 * @returns The file, or null when none was uploaded or the row no longer opens.
 */
export function readResumeFile(
  dependencies: Pick<ResumeFileDependencies, "database" | "vault">,
): StoredResumeFile | null {
  const row = dependencies.database.db
    .select()
    .from(settings)
    .where(eq(settings.key, RESUME_FILE_SETTING_KEY))
    .get();

  if (row === undefined) {
    return null;
  }

  try {
    const envelope = EnvelopeSchema.parse(
      JSON.parse(
        dependencies.vault.open("settings", RESUME_FILE_SETTING_KEY, row.value),
      ),
    );

    const bytes = new Uint8Array(Buffer.from(envelope.base64, "base64"));

    if (bytes.byteLength === 0) {
      return null;
    }

    return { bytes, filename: envelope.filename };
  } catch {
    return null;
  }
}

/**
 * Removes the stored resume file, used when a new upload replaces the old one or the profile is reset.
 * @param dependencies The database.
 */
export function clearResumeFile(
  dependencies: Pick<ResumeFileDependencies, "database">,
): void {
  dependencies.database.db
    .delete(settings)
    .where(eq(settings.key, RESUME_FILE_SETTING_KEY))
    .run();
}
