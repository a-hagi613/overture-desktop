/**
 * The user's question bank (`docs/SPEC.md` §8 step 4, §14.1 `questions`).
 *
 * The bank remembers what a question *is* once it has been decided, so the same wording never costs a second
 * mapping call. The database version stores only the HMAC fingerprint of the folded text (`§16`) through the
 * canonical `core/questions` repository, because the label itself is personal data.
 */

import {
  findQuestion,
  normalizeQuestionText,
  upsertQuestion,
} from "../core/questions.ts";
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
 * The in-memory bank.
 * @returns A bank that keeps mappings for the life of the process.
 */
export function memoryQuestionBank(): QuestionBank {
  const entries = new Map<string, BankEntry>();

  return {
    lookup: (label) => entries.get(normalizeQuestionText(label)) ?? null,
    remember: (label, mapping) => {
      entries.set(normalizeQuestionText(label), {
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
      const row = findQuestion(options.database, options.vault, label);

      if (row === null) {
        return null;
      }

      const kind = kindOf(row.kind);

      return kind === null ? null : { factKey: row.factKey, kind };
    },
    remember: (label, mapping) => {
      upsertQuestion(options.database, options.vault, {
        factKey: mapping.factKey,
        kind: mapping.kind,
        text: label,
      });
    },
  };
}
