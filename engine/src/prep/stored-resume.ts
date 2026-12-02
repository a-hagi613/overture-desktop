/**
 * The newest uploaded resume, read back for the steps that cite it (`docs/SPEC.md` §7.0 step 2, §8 step 5).
 *
 * The text and the numbered lines are sealed per row in `user_resumes`; the upload replaces the previous resume, so
 * there is at most one. Preparation reads the text here, the API reads both, and neither logs a value.
 */

import { z } from "zod";

import { userResumes } from "@overture/shared/db/desktop-schema";

import type { Vault } from "../db/crypto.ts";
import type { EngineDatabase } from "../db/open.ts";

const StoredLinesSchema = z.array(
  z.object({ id: z.string().min(1), text: z.string().min(1) }),
);

/** One stored resume, decrypted. */
export interface StoredResume {
  filename: string;
  text: string;
  lines: { id: string; text: string }[];
}

/**
 * Reads the newest stored resume, decrypting the text and the lines.
 * @param dependencies The database and the vault.
 * @returns The resume, or null when none has been uploaded.
 */
export function readStoredResume(dependencies: {
  database: EngineDatabase;
  vault: Vault;
}): StoredResume | null {
  const row = dependencies.database.db.select().from(userResumes).get();

  if (row === undefined) {
    return null;
  }

  return {
    filename: dependencies.vault.openIfSealed(
      "user_resumes",
      row.id,
      row.filename,
    ),
    lines: StoredLinesSchema.parse(
      JSON.parse(
        dependencies.vault.open("user_resumes", row.id, row.linesJson),
      ),
    ),
    text: dependencies.vault.open("user_resumes", row.id, row.extractedText),
  };
}
