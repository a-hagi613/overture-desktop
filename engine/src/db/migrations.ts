/**
 * Drizzle migration discovery and application (`docs/SPEC.md` §4.1, §14.1).
 *
 * The SQL files ship as Tauri resources next to the compiled engine, so the packaged engine looks beside its own
 * executable first. A development checkout looks in `engine/drizzle` instead. The same code runs both ways, so
 * the packaged smoke test exercises the real path rather than a test-only one.
 */

import { existsSync } from "node:fs";
import { dirname, join } from "node:path";

import { migrate } from "drizzle-orm/bun-sqlite/migrator";

import type { EngineDatabase } from "./open.ts";

/** The folder name Tauri ships the generated SQL in. */
export const MIGRATIONS_FOLDER_NAME = "drizzle";

/** The error raised when neither the packaged nor the development migrations folder exists. */
export class MigrationsNotFoundError extends Error {
  readonly candidates: readonly string[];

  constructor(candidates: readonly string[]) {
    super(`no Drizzle migrations found; looked in ${candidates.join(", ")}`);
    this.name = "MigrationsNotFoundError";
    this.candidates = candidates;
  }
}

/** Where the migration folders live, injectable so tests can prove the packaged-first order. */
export interface MigrationsFolderOptions {
  /** The directory holding the built executable; defaults to the running process's directory. */
  executableDir?: string;
  /** The development checkout's `engine/drizzle`; defaults to the file-relative path. */
  developmentDir?: string;
}

function defaultDevelopmentDir(): string {
  return join(import.meta.dir, "..", "..", "drizzle");
}

function hasMigrations(folder: string): boolean {
  return existsSync(join(folder, "meta", "_journal.json"));
}

/**
 * Resolves the migrations folder, packaged location first.
 * @param options Optional overrides for the executable and development directories.
 * @returns The first folder that contains `meta/_journal.json`.
 * @throws {MigrationsNotFoundError} When no candidate exists.
 */
export function resolveMigrationsFolder(
  options: MigrationsFolderOptions = {},
): string {
  const executableDir = options.executableDir ?? dirname(process.execPath);
  const developmentDir = options.developmentDir ?? defaultDevelopmentDir();

  const candidates = [
    join(executableDir, MIGRATIONS_FOLDER_NAME),
    join(executableDir, "resources", MIGRATIONS_FOLDER_NAME),
    developmentDir,
  ];

  const found = candidates.find((candidate) => hasMigrations(candidate));

  if (found === undefined) {
    throw new MigrationsNotFoundError(candidates);
  }

  return found;
}

/**
 * Applies every pending migration inside the database.
 * @param database The open desktop database.
 * @param folder The migrations folder; resolved automatically when omitted.
 * @returns The folder that was applied.
 */
export function migrateEngineDatabase(
  database: EngineDatabase,
  folder?: string,
): string {
  const migrationsFolder = folder ?? resolveMigrationsFolder();

  migrate(database.db, { migrationsFolder });

  return migrationsFolder;
}
