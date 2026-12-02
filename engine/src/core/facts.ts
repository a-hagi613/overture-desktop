/**
 * The question bank, stored in the encrypted `facts` table (`docs/SPEC.md` §8, §14.1, §15).
 *
 * `GET|PUT /api/v1/question-bank` read and write these rows, and "Remember" on the review card adds one. The
 * value is sealed under the fact key; the label comes from the shared fact table when the key is a known fact.
 */

import { eq } from "drizzle-orm";
import type { z } from "zod";

import type {
  QuestionBank,
  QuestionBankEntrySchema,
} from "@overture/shared/api";
import { facts } from "@overture/shared/db/desktop-schema";
import {
  factLabelFor,
  isCountryScopedFactKey,
  isCurrencyScopedFactKey,
} from "@overture/shared/facts";

import type { Vault } from "../db/crypto.ts";
import type { EngineDatabase } from "../db/open.ts";
import type { Clock } from "./clock.ts";

type QuestionBankEntry = z.output<typeof QuestionBankEntrySchema>;

/** A fact key split into its base key and optional country/currency scope. */
interface ScopedKey {
  key: string;
  scope: string | null;
}

/** The collaborators the question bank needs. */
export interface FactDependencies {
  database: EngineDatabase;
  vault: Vault;
  clock: Clock;
}

const FACT_TABLE = "facts";

function entrySource(source: string): QuestionBankEntry["source"] {
  if (source === "fact" || source === "bank" || source === "user") {
    return source;
  }

  return "user";
}

function splitScopedKey(key: string): ScopedKey {
  const separator = key.indexOf(":");

  if (separator <= 0) {
    return { key, scope: null };
  }

  const base = key.slice(0, separator);

  if (!isCountryScopedFactKey(base) && !isCurrencyScopedFactKey(base)) {
    return { key, scope: null };
  }

  return { key: base, scope: key.slice(separator + 1) };
}

/**
 * Reads every question-bank entry, decrypting each value.
 * @param dependencies The database, vault and clock.
 * @returns The question bank.
 */
export function readQuestionBank(dependencies: FactDependencies): QuestionBank {
  const rows = dependencies.database.db.select().from(facts).all();

  const sorted = rows.toSorted((left, right) =>
    left.key.localeCompare(right.key),
  );

  const entries = sorted.map((row): QuestionBankEntry => {
    const scoped = splitScopedKey(row.key);
    const label = factLabelFor(scoped.key) ?? scoped.key;

    return {
      key: row.key,
      label,
      value: dependencies.vault.open(FACT_TABLE, row.key, row.value),
      scope: scoped.scope,
      source: entrySource(row.source),
    };
  });

  return { entries };
}

/**
 * Replaces the whole question bank.
 * @param dependencies The database, vault and clock.
 * @param bank The entries to store.
 * @returns The stored bank, read back.
 */
export function writeQuestionBank(
  dependencies: FactDependencies,
  bank: QuestionBank,
): QuestionBank {
  const now = dependencies.clock.now().toISOString();
  const wanted = new Set(bank.entries.map((entry) => entry.key));

  dependencies.database.sqlite.transaction(() => {
    for (const row of dependencies.database.db.select().from(facts).all()) {
      if (!wanted.has(row.key)) {
        dependencies.database.db
          .delete(facts)
          .where(eq(facts.key, row.key))
          .run();
      }
    }

    for (const entry of bank.entries) {
      upsertFact(dependencies, {
        key: entry.key,
        value: entry.value,
        source: entry.source,
        at: now,
      });
    }
  })();

  return readQuestionBank(dependencies);
}

/**
 * Inserts or updates one fact value.
 * @param dependencies The database, vault and clock.
 * @param fact The key, plaintext value, source and timestamp.
 */
export function upsertFact(
  dependencies: FactDependencies,
  fact: { key: string; value: string; source: string; at: string },
): void {
  const sealed = dependencies.vault.seal(FACT_TABLE, fact.key, fact.value);

  dependencies.database.db
    .insert(facts)
    .values({
      key: fact.key,
      value: sealed,
      source: fact.source,
      updatedAt: fact.at,
    })
    .onConflictDoUpdate({
      target: facts.key,
      set: { value: sealed, source: fact.source, updatedAt: fact.at },
    })
    .run();
}
