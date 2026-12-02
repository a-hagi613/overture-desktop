/**
 * Reading and writing `application_answers` and `documents` (`docs/SPEC.md` §14.1, §15).
 *
 * Both tables hold encrypted values: every read opens the ciphertext with the row's own id as additional data,
 * and every write seals it the same way. Repositories only ever hand plaintext to the API boundary; nothing
 * below this module logs a value.
 */

import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";
import { z } from "zod";

import type {
  ApplicationAnswer,
  ApplicationDocument,
} from "@overture/shared/api";
import {
  applicationAnswers,
  documents,
  facts,
} from "@overture/shared/db/desktop-schema";

import type { Vault } from "../db/crypto.ts";
import type { EngineDatabase } from "../db/open.ts";
import { questionFingerprint, upsertQuestion } from "./questions.ts";
import type { Clock } from "./clock.ts";

/** The collaborators an answer repository needs. */
export interface AnswersDependencies {
  database: EngineDatabase;
  vault: Vault;
  clock: Clock;
}

const ANSWER_TABLE = "application_answers";

/** The citations a document stored; a malformed row reads as "no citations" rather than throwing. */
const DocumentCitationListSchema = z.array(
  z.object({ sentence: z.string().min(1), resumeLineIds: z.array(z.string()) }),
);

const DOCUMENT_TABLE = "documents";

function sourceOrUser(source: string): ApplicationAnswer["source"] {
  if (
    source === "fact" ||
    source === "bank" ||
    source === "guess" ||
    source === "writing" ||
    source === "user" ||
    source === "blank"
  ) {
    return source;
  }

  return "user";
}

/**
 * Reads every answer of one application, decrypting each value.
 * @param dependencies The database and vault.
 * @param applicationId The application.
 * @returns The answers in stable field order.
 */
export function readAnswers(
  dependencies: AnswersDependencies,
  applicationId: string,
): ApplicationAnswer[] {
  const rows = dependencies.database.db
    .select()
    .from(applicationAnswers)
    .where(eq(applicationAnswers.applicationId, applicationId))
    .all();

  const sorted = rows.toSorted((left, right) =>
    left.fieldId.localeCompare(right.fieldId),
  );

  return sorted.map((row) => {
    const answer: ApplicationAnswer = {
      fieldId: row.fieldId,
      label: row.label,
      value: dependencies.vault.open(ANSWER_TABLE, row.id, row.value),
      source: sourceOrUser(row.source),
      flagged: row.flagged,
      required: row.required,
    };

    if (row.fieldType !== null) {
      answer.fieldType = row.fieldType;
    }

    return answer;
  });
}

/**
 * Reads every generated document of one application, decrypting each body.
 * @param dependencies The database and vault.
 * @param applicationId The application.
 * @returns The documents.
 */
export function readDocuments(
  dependencies: AnswersDependencies,
  applicationId: string,
): ApplicationDocument[] {
  const rows = dependencies.database.db
    .select()
    .from(documents)
    .where(eq(documents.applicationId, applicationId))
    .all();

  return rows.map((row) => {
    const document: ApplicationDocument = {
      kind: documentKind(row.kind),
      body: dependencies.vault.open(DOCUMENT_TABLE, row.id, row.body),
    };

    const citations = DocumentCitationListSchema.safeParse(
      JSON.parse(row.citations),
    );

    if (citations.success && citations.data.length > 0) {
      document.citations = citations.data;
    }

    return document;
  });
}

function documentKind(kind: string): ApplicationDocument["kind"] {
  if (kind === "cover_letter" || kind === "why_us" || kind === "dossier") {
    return kind;
  }

  return "cover_letter";
}

/**
 * Replaces every answer of one application, sealing each value under its own row id.
 * @param dependencies The database and vault.
 * @param applicationId The application.
 * @param answers The answers to store.
 */
export function replaceAnswers(
  dependencies: AnswersDependencies,
  applicationId: string,
  answers: readonly ApplicationAnswer[],
): void {
  dependencies.database.sqlite.transaction(() => {
    dependencies.database.db
      .delete(applicationAnswers)
      .where(eq(applicationAnswers.applicationId, applicationId))
      .run();

    for (const answer of answers) {
      const id = randomUUID();

      dependencies.database.db
        .insert(applicationAnswers)
        .values({
          id,
          applicationId,
          fieldId: answer.fieldId,
          label: answer.label,
          value: dependencies.vault.seal(ANSWER_TABLE, id, answer.value),
          source: answer.source,
          flagged: answer.flagged,
          required: answer.required ?? false,
          fieldType: answer.fieldType ?? null,
        })
        .run();
    }
  })();
}

/**
 * Replaces every document of one application, sealing each body under its own row id.
 * @param dependencies The database and vault.
 * @param applicationId The application.
 * @param applicationDocuments The documents to store.
 */
export function replaceDocuments(
  dependencies: AnswersDependencies,
  applicationId: string,
  applicationDocuments: readonly ApplicationDocument[],
): void {
  dependencies.database.sqlite.transaction(() => {
    dependencies.database.db
      .delete(documents)
      .where(eq(documents.applicationId, applicationId))
      .run();

    for (const document of applicationDocuments) {
      const id = randomUUID();

      dependencies.database.db
        .insert(documents)
        .values({
          id,
          applicationId,
          kind: document.kind,
          body: dependencies.vault.seal(DOCUMENT_TABLE, id, document.body),
          citations: JSON.stringify(document.citations ?? []),
        })
        .run();
    }
  })();
}

/** One answer edit from the review card (`PATCH …/answers`). */
export interface AnswerEdit {
  fieldId: string;
  value: string;
  remember?: boolean | undefined;
}

/**
 * Applies the card's edits, creating answers the preparation package has not written yet.
 * @param dependencies The database, vault and clock.
 * @param applicationId The application.
 * @param edits The edits from the request.
 */
export function patchAnswers(
  dependencies: AnswersDependencies,
  applicationId: string,
  edits: readonly AnswerEdit[],
): void {
  const now = dependencies.clock.now().toISOString();

  dependencies.database.sqlite.transaction(() => {
    for (const edit of edits) {
      const existing = dependencies.database.db
        .select()
        .from(applicationAnswers)
        .where(
          and(
            eq(applicationAnswers.applicationId, applicationId),
            eq(applicationAnswers.fieldId, edit.fieldId),
          ),
        )
        .get();

      if (existing === undefined) {
        const id = randomUUID();

        dependencies.database.db
          .insert(applicationAnswers)
          .values({
            id,
            applicationId,
            fieldId: edit.fieldId,
            label: edit.fieldId,
            value: dependencies.vault.seal(ANSWER_TABLE, id, edit.value),
            source: "user",
            flagged: false,
            required: false,
          })
          .run();
      } else {
        dependencies.database.db
          .update(applicationAnswers)
          .set({
            value: dependencies.vault.seal(
              ANSWER_TABLE,
              existing.id,
              edit.value,
            ),
            source: "user",
          })
          .where(eq(applicationAnswers.id, existing.id))
          .run();
      }

      if (
        edit.remember === true &&
        existing !== undefined &&
        edit.value.trim() !== ""
      ) {
        // "Remember" answers this question on every later card (§8). The question text is personal, so the bank
        // keys on its HMAC and the value lives under a key derived from that HMAC, never under the label.
        const factKey = `remembered_${questionFingerprint(dependencies.vault, existing.label)}`;

        dependencies.database.db
          .insert(facts)
          .values({
            key: factKey,
            value: dependencies.vault.seal("facts", factKey, edit.value),
            source: "user",
            updatedAt: now,
          })
          .onConflictDoUpdate({
            target: facts.key,
            set: {
              value: dependencies.vault.seal("facts", factKey, edit.value),
              source: "user",
              updatedAt: now,
            },
          })
          .run();

        upsertQuestion(dependencies.database, dependencies.vault, {
          factKey,
          kind: "fact",
          text: existing.label,
        });
      }
    }
  })();
}
