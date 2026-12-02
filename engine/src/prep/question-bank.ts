/**
 * The user's question bank (`docs/SPEC.md` §8 step 4, §14.1 `questions`).
 *
 * The bank remembers what a question *is* once it has been decided, so the same wording never costs a second
 * mapping call. P2's database implementation keys the table by an HMAC of the normalised question text, because
 * the label itself is personal data that must not sit in a plain index (`§16`); this module is the port that
 * implementation fills, plus an in-memory version for tests and the browser preview.
 */

import { eq } from "drizzle-orm";

import { questions } from "@overture/shared/db/desktop-schema";

import type { EngineDatabase } from "../db/open.ts";
import type { Vault } from "../db/crypto.ts";
import { MODEL_ANSWER_KINDS } from "./mapping.ts";
import type { QuestionMapping } from "./mapping.ts";

/** One remembered mapping. */
export interface BankEntry {
  kind: QuestionMapping["kind"];
  factKey: string | null;
}

/** The user's saved question knowledge. */
export interface QuestionBank {
  lookup: (label: string) => BankEntry | null;
  remember: (label: string, mapping: BankEntry) => void;
}

/**
 * Text the bank keys on: case, accents and punctuation do not make a new question.
 * @param label The label a form shows.
 * @returns The folded label a bank hashes.
 */
export function normaliseQuestionText(label: string): string {
  return label
    .normalize("NFKD")
    .replaceAll(/\p{M}/gu, "")
    .toLowerCase()
    .replaceAll(/[^\p{L}\p{N}]+/gu, " ")
    .replaceAll(/\s+/gu, " ")
    .trim();
}

/**
 * The in-memory bank.
 * @returns A bank that keeps mappings for the life of the process.
 */
export function memoryQuestionBank(): QuestionBank {
  const entries = new Map<string, BankEntry>();

  return {
    lookup: (label) => entries.get(normaliseQuestionText(label)) ?? null,
    remember: (label, mapping) => {
      entries.set(normaliseQuestionText(label), {
        kind: mapping.kind,
        factKey: mapping.factKey,
      });
    },
  };
}

/** What the database-backed bank needs. */
export interface DatabaseQuestionBankOptions {
  database: EngineDatabase;
  vault: Vault;
}

function kindOf(value: string): BankEntry["kind"] | null {
  return MODEL_ANSWER_KINDS.find((kind) => kind === value) ?? null;
}

/**
 * The bank the engine uses: `questions` keyed by an HMAC of the folded label, never by the label itself (§16).
 *
 * "Remember" on a review card writes the same rows through `patchAnswers`, so a question the user answered once
 * is answered from their own words on the next card instead of reaching the mapping call again.
 *
 * @param options The database and the vault's lookup fingerprint.
 * @returns The database-backed bank.
 */
export function databaseQuestionBank(
  options: DatabaseQuestionBankOptions,
): QuestionBank {
  return {
    lookup: (label) => {
      const row = options.database.db
        .select()
        .from(questions)
        .where(
          eq(
            questions.textHmac,
            options.vault.fingerprint(normaliseQuestionText(label)),
          ),
        )
        .get();

      if (row === undefined) {
        return null;
      }

      const kind = kindOf(row.kind);

      return kind === null ? null : { factKey: row.factKey, kind };
    },
    remember: (label, mapping) => {
      const textHmac = options.vault.fingerprint(normaliseQuestionText(label));

      options.database.db
        .insert(questions)
        .values({ factKey: mapping.factKey, kind: mapping.kind, textHmac })
        .onConflictDoUpdate({
          set: { factKey: mapping.factKey, kind: mapping.kind },
          target: questions.textHmac,
        })
        .run();
    },
  };
}
