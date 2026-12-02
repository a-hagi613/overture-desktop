/**
 * The onboarding, facts, resume and recovery routes (`docs/SPEC.md` §7.0, §14.1).
 *
 * The engine is the one place a user's confirmed facts, resume text and database key live. Facts and resume text
 * are sealed per value with the same vault every other repository uses; the recovery file is the one deliberate
 * copy of the master key, encrypted under a user passphrase. Nothing here logs a value.
 */

import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { eq } from "drizzle-orm";
import { z } from "zod";

import type {
  FactEntry,
  FactsMap,
  FactsUpdateRequest,
  ResumeReview,
  SearchProfile,
} from "@overture/shared/api";
import { FactSourceSchema, FactsMapSchema } from "@overture/shared/api";
import {
  facts,
  settings as settingsTable,
  userResumes,
} from "@overture/shared/db/desktop-schema";
import { isFactKey } from "@overture/shared/facts";

import type { AiClient } from "../ai/client.ts";
import { upsertFact } from "../core/facts.ts";
import type { Clock } from "../core/clock.ts";
import {
  RecoveryFileSchema,
  exportRecoveryFile,
  importRecoveryFile,
} from "../db/crypto.ts";
import type { Vault } from "../db/crypto.ts";
import type { EngineDatabase } from "../db/open.ts";
import { resumeLines } from "../prep/grounding.ts";
import { extractResumeText, readResume } from "../prep/resume.ts";
import type { ResumeRead, ResumeTextRead } from "../prep/resume.ts";
import { storeResumeFile } from "../prep/resume-file.ts";

export { readStoredResume } from "../prep/stored-resume.ts";

/** The settings key the onboarding flags live under. */
export const ONBOARDING_STATE_KEY = "onboarding.state";

/** The progress flags the engine records; `preferencesSaved` is derived from the saved profiles. */
export interface OnboardingFlags {
  signedIn: boolean;
  resumeUploaded: boolean;
  gapsDone: boolean;
  planChosen: boolean;
  started: boolean;
}

/** The six-step progress the onboarding screens resume from. */
export interface OnboardingProgress extends OnboardingFlags {
  preferencesSaved: boolean;
}

const StoredOnboardingSchema = z.object({
  gapsDone: z.boolean().optional(),
  planChosen: z.boolean().optional(),
  resumeUploaded: z.boolean().optional(),
  signedIn: z.boolean().optional(),
  started: z.boolean().optional(),
});

const DEFAULT_FLAGS: OnboardingFlags = {
  gapsDone: false,
  planChosen: false,
  resumeUploaded: false,
  signedIn: false,
  started: false,
};

/** A route-level refusal that becomes a JSON error body. */
export class OnboardingError extends Error {
  readonly status: 400 | 404 | 409 | 500;

  readonly code: string;

  constructor(status: 400 | 404 | 409 | 500, code: string, message: string) {
    super(message);
    this.name = "OnboardingError";
    this.status = status;
    this.code = code;
  }
}

/** What the onboarding routes read and write. */
export interface OnboardingDependencies {
  database: EngineDatabase;
  vault: Vault;
  clock: Clock;
  /** The user's confirmed facts plus the saved search profiles, for progress. */
  profiles: () => readonly SearchProfile[];
  /** Null while AI work is unavailable; the resume reader then keeps only the numbered lines. */
  ai: AiClient | null;
  /** The sign-in identity that fills a name and email the PDF leaves out. */
  identity?: { name: string; email: string };
  /** Reads a PDF's text; overridden by tests so they do not need a fixture PDF. */
  extractText?: (bytes: Uint8Array) => Promise<ResumeTextRead>;
}

/** The master key the recovery routes export and replace. */
export interface RecoveryDependencies {
  masterKey: Uint8Array;
  databasePath: string;
  /** Called after a recovery import succeeds, so the shell can put the key back in the OS keychain. */
  onImportedKey?: (key: Uint8Array) => void;
}

function readFlags(database: EngineDatabase): OnboardingFlags {
  const row = database.db
    .select()
    .from(settingsTable)
    .where(eq(settingsTable.key, ONBOARDING_STATE_KEY))
    .get();

  if (row === undefined) {
    return { ...DEFAULT_FLAGS };
  }

  try {
    const parsed = StoredOnboardingSchema.safeParse(JSON.parse(row.value));

    if (!parsed.success) {
      return { ...DEFAULT_FLAGS };
    }

    return {
      gapsDone: parsed.data.gapsDone === true,
      planChosen: parsed.data.planChosen === true,
      resumeUploaded: parsed.data.resumeUploaded === true,
      signedIn: parsed.data.signedIn === true,
      started: parsed.data.started === true,
    };
  } catch (error) {
    if (error instanceof SyntaxError) {
      return { ...DEFAULT_FLAGS };
    }

    throw error;
  }
}

function writeFlags(
  database: EngineDatabase,
  clock: Clock,
  patch: Partial<OnboardingFlags>,
): OnboardingFlags {
  const next = { ...readFlags(database), ...patch };

  database.db
    .insert(settingsTable)
    .values({
      key: ONBOARDING_STATE_KEY,
      value: JSON.stringify(next),
      updatedAt: clock.now().toISOString(),
    })
    .onConflictDoUpdate({
      target: settingsTable.key,
      set: {
        value: JSON.stringify(next),
        updatedAt: clock.now().toISOString(),
      },
    })
    .run();

  return next;
}

/**
 * The five-step progress the onboarding screens resume from (`§7.0`).
 * @param dependencies The database, clock and saved profiles.
 * @returns The progress, with `preferencesSaved` read from the saved profiles.
 */
export function readOnboardingProgress(
  dependencies: OnboardingDependencies,
): OnboardingProgress {
  const flags = readFlags(dependencies.database);

  return {
    ...flags,
    preferencesSaved: dependencies.profiles().length > 0,
  };
}

/**
 * Marks one onboarding step done.
 * @param dependencies The database and clock.
 * @param patch The flags to set.
 */
export function markOnboarding(
  dependencies: Pick<OnboardingDependencies, "database" | "clock">,
  patch: Partial<OnboardingFlags>,
): void {
  writeFlags(dependencies.database, dependencies.clock, patch);
}

/**
 * Reads every confirmed, unscoped fact.
 * @param dependencies The database and vault.
 * @returns The fact map; a scoped key stays in the question bank, not this map.
 */
export function readFacts(
  dependencies: Pick<OnboardingDependencies, "database" | "vault">,
): FactsMap {
  const values: Record<string, string> = {};

  for (const row of dependencies.database.db.select().from(facts).all()) {
    if (!isFactKey(row.key)) {
      continue;
    }

    values[row.key] = dependencies.vault.open("facts", row.key, row.value);
  }

  return FactsMapSchema.parse(values);
}

/**
 * Reads where each confirmed, unscoped fact came from, for the profile screen's source chips.
 * @param dependencies The database.
 * @returns One entry per fact key the table holds.
 */
export function readFactEntries(
  dependencies: Pick<OnboardingDependencies, "database">,
): FactEntry[] {
  return dependencies.database.db
    .select()
    .from(facts)
    .all()
    .flatMap((row) => {
      if (!isFactKey(row.key)) {
        return [];
      }

      const source = FactSourceSchema.safeParse(row.source);

      return [{ key: row.key, source: source.success ? source.data : "user" }];
    });
}

/**
 * Merges confirmed facts into the encrypted `facts` table. Only the keys the user answered are written, so a
 * resume's facts stay when the gaps screen saves only the missing ones.
 * @param dependencies The database, vault and clock.
 * @param update The facts and their source.
 * @returns The whole confirmed map, read back.
 */
export function saveFacts(
  dependencies: Pick<OnboardingDependencies, "database" | "vault" | "clock">,
  update: FactsUpdateRequest,
): FactsMap {
  const now = dependencies.clock.now().toISOString();
  const source = update.source ?? "user";

  dependencies.database.sqlite.transaction(() => {
    for (const [key, value] of Object.entries(update.facts)) {
      if (!isFactKey(key) || value.trim() === "") {
        continue;
      }

      upsertFact(
        {
          database: dependencies.database,
          vault: dependencies.vault,
          clock: dependencies.clock,
        },
        { at: now, key, source, value },
      );
    }
  })();

  markOnboarding(dependencies, { gapsDone: true });

  return readFacts(dependencies);
}

function decodePdf(pdfBase64: string): Uint8Array {
  try {
    const bytes = new Uint8Array(Buffer.from(pdfBase64, "base64"));

    if (bytes.byteLength === 0) {
      throw new OnboardingError(
        400,
        "invalid_resume",
        "the resume upload is empty",
      );
    }

    return bytes;
  } catch (error) {
    if (error instanceof OnboardingError) {
      throw error;
    }

    throw new OnboardingError(
      400,
      "invalid_resume",
      "the resume upload is not base64",
    );
  }
}

function factsOf(read: ResumeRead): FactsMap {
  const values: Record<string, string> = {};

  for (const fact of read.facts) {
    values[fact.key] = fact.value;
  }

  return FactsMapSchema.parse(values);
}

/**
 * Reads one uploaded resume, stores it encrypted and persists the grounded facts.
 * @param dependencies The AI client, database, vault and clock.
 * @param input The base64 PDF and its optional filename.
 * @returns The facts, the numbered lines and the filename.
 */
export async function readAndStoreResume(
  dependencies: OnboardingDependencies,
  input: { pdfBase64: string; filename?: string | undefined },
): Promise<ResumeReview> {
  const bytes = decodePdf(input.pdfBase64);
  const extract = dependencies.extractText ?? extractResumeText;
  const text = await extract(bytes);

  if (text.kind !== "text") {
    throw new OnboardingError(400, "resume_unreadable", text.detail);
  }

  const identity = dependencies.identity ?? { email: "", name: "" };

  const read: ResumeRead =
    dependencies.ai === null
      ? {
          facts: [],
          lines: resumeLines(text.text),
          status: "unavailable",
        }
      : await readResume({
          ai: dependencies.ai,
          identity,
          text: text.text,
        });

  const id = randomUUID();
  const at = dependencies.clock.now().toISOString();
  const filename = input.filename ?? "resume.pdf";

  dependencies.database.sqlite.transaction(() => {
    // One resume at a time: the newest upload replaces the previous text and lines.
    dependencies.database.db.delete(userResumes).run();

    dependencies.database.db
      .insert(userResumes)
      .values({
        extractedText: dependencies.vault.seal("user_resumes", id, text.text),
        filename: dependencies.vault.seal("user_resumes", id, filename),
        id,
        linesJson: dependencies.vault.seal(
          "user_resumes",
          id,
          JSON.stringify(read.lines),
        ),
        uploadedAt: at,
      })
      .run();

    // §10.2: submitting must upload the real PDF, so the bytes are kept beside the extracted text. The one
    // resume is replaced atomically with its text and lines.
    storeResumeFile(
      {
        clock: dependencies.clock,
        database: dependencies.database,
        vault: dependencies.vault,
      },
      { bytes, filename },
    );

    for (const fact of read.facts) {
      upsertFact(
        {
          database: dependencies.database,
          vault: dependencies.vault,
          clock: dependencies.clock,
        },
        { at, key: fact.key, source: fact.source, value: fact.value },
      );
    }
  })();

  markOnboarding(dependencies, { resumeUploaded: true });

  return {
    facts: factsOf(read),
    filename,
    lines: read.lines.map((line) => line.text),
  };
}

/** The absolute path an exported recovery file is written to.
 * @param databasePath The desktop database file path.
 * @returns The recovery file's path beside the database.
 */
export function recoveryFilePath(databasePath: string): string {
  return join(dirname(databasePath), "overture-recovery.overture-recovery");
}

/** Where an exported recovery file was written. */
export interface RecoveryExport {
  path: string;
}

/** The answer the web key-missing screen reads after a successful import. */
export interface RecoveryImportResult {
  ok: true;
}

/**
 * Writes the passphrase-encrypted master key to a recovery file beside the database (`§14.1`).
 * @param dependencies The master key and database path.
 * @param passphrase The user's passphrase.
 * @param createdAt The timestamp written into the file.
 * @returns Where the file was written.
 */
export function writeRecoveryFile(
  dependencies: RecoveryDependencies,
  passphrase: string,
  createdAt: string,
): RecoveryExport {
  const file = exportRecoveryFile(
    dependencies.masterKey,
    passphrase,
    createdAt,
  );

  const path = recoveryFilePath(dependencies.databasePath);

  writeFileSync(path, `${JSON.stringify(file, null, 2)}\n`, { mode: 0o600 });

  return { path };
}

/**
 * Opens a recovery file and hands the recovered key to the shell, which stores it in the OS keychain.
 * @param dependencies The recovery callback.
 * @param input The base64 file and its passphrase.
 * @returns `{ok: true}` once the key was recovered.
 */
export function importRecovery(
  dependencies: RecoveryDependencies,
  input: { file: string; passphrase: string },
): RecoveryImportResult {
  let parsed: unknown;

  try {
    parsed = JSON.parse(Buffer.from(input.file, "base64").toString("utf8"));
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new OnboardingError(
        400,
        "invalid_recovery_file",
        "the recovery file is not valid JSON",
      );
    }

    throw error;
  }

  const file = RecoveryFileSchema.safeParse(parsed);

  if (!file.success) {
    throw new OnboardingError(
      400,
      "invalid_recovery_file",
      "the recovery file is malformed",
    );
  }

  try {
    const key = importRecoveryFile(file.data, input.passphrase);

    dependencies.onImportedKey?.(key);

    return { ok: true };
  } catch (error) {
    if (error instanceof Error) {
      throw new OnboardingError(
        400,
        "recovery_failed",
        "the recovery file did not open",
      );
    }

    throw error;
  }
}
