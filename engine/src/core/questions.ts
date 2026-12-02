/**
 * The question fingerprint table (`docs/SPEC.md` §14.1).
 *
 * A globally new question is recognised next time by its text, but the text itself is never stored: the row's
 * primary key is an HMAC-SHA256 fingerprint under the master key, so the database cannot be searched for a
 * question the user typed without the key.
 */

import { eq } from "drizzle-orm";

import { questions } from "@overture/shared/db/desktop-schema";

import type { Vault } from "../db/crypto.ts";
import type { EngineDatabase } from "../db/open.ts";

/** One stored question: its HMAC, the mapping kind and the fact it answers. */
export interface StoredQuestion {
  textHmac: string;
  kind: string;
  factKey: string | null;
}

/**
 * Normalises question text before fingerprinting, so case and spacing do not create duplicates.
 * @param text The ATS question text.
 * @returns Lower-case text with collapsed whitespace.
 */
export function normalizeQuestionText(text: string): string {
  return text.trim().replaceAll(/\s+/gu, " ").toLowerCase();
}

/**
 * The lookup fingerprint for a question's text.
 * @param vault The master-key vault.
 * @param text The ATS question text.
 * @returns The HMAC-SHA256 hex fingerprint.
 */
export function questionFingerprint(vault: Vault, text: string): string {
  return vault.fingerprint(`question:${normalizeQuestionText(text)}`);
}

/**
 * Finds a previously mapped question without stored plaintext.
 * @param database The desktop database.
 * @param vault The master-key vault.
 * @param text The ATS question text.
 * @returns The row, or null when the question is new.
 */
export function findQuestion(
  database: EngineDatabase,
  vault: Vault,
  text: string,
): StoredQuestion | null {
  const fingerprinted = questionFingerprint(vault, text);

  const row = database.db
    .select()
    .from(questions)
    .where(eq(questions.textHmac, fingerprinted))
    .get();

  if (row === undefined) {
    return null;
  }

  return {
    textHmac: row.textHmac,
    kind: row.kind,
    factKey: row.factKey,
  };
}

/**
 * Stores one question mapping under its fingerprint.
 * @param database The desktop database.
 * @param vault The master-key vault.
 * @param question The text, its kind and the fact key it answers.
 */
export function upsertQuestion(
  database: EngineDatabase,
  vault: Vault,
  question: { text: string; kind: string; factKey: string | null },
): void {
  const textHmac = questionFingerprint(vault, question.text);

  database.db
    .insert(questions)
    .values({
      textHmac,
      kind: question.kind,
      factKey: question.factKey,
    })
    .onConflictDoUpdate({
      target: questions.textHmac,
      set: { kind: question.kind, factKey: question.factKey },
    })
    .run();
}
