/**
 * Opening the desktop database (`docs/SPEC.md` §14.1).
 *
 * The engine keeps every piece of job data in one SQLite file on the user's computer. The file is opened in
 * WAL mode with `synchronous=FULL` so a completed commit survives a power loss, foreign keys are enforced so
 * an orphaned answer can never exist, and the path is checked against the synced-folder list before anything
 * is created.
 */

import { existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

import { Database } from "bun:sqlite";
import { drizzle } from "drizzle-orm/bun-sqlite";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";

import {
  applicationAnswers,
  applications,
  artifacts,
  atsAccounts,
  companies,
  documents,
  events,
  facts,
  jobs,
  mailAccount,
  pacing,
  planCache,
  postings,
  questions,
  searchProfiles,
  settings,
  userResumes,
} from "@overture/shared/db/desktop-schema";

const desktopSchema = {
  applicationAnswers,
  applications,
  artifacts,
  atsAccounts,
  companies,
  documents,
  events,
  facts,
  jobs,
  mailAccount,
  pacing,
  planCache,
  postings,
  questions,
  searchProfiles,
  settings,
  userResumes,
};

export type EngineSchema = typeof desktopSchema;

export type EngineDrizzle = BunSQLiteDatabase<EngineSchema>;

/** The open desktop database: the raw `bun:sqlite` handle and the typed Drizzle client share one connection. */
export interface EngineDatabase {
  /** The absolute path of the SQLite file. */
  path: string;
  /** The raw handle, used for pragmas and cheap health probes. */
  sqlite: Database;
  /** The typed client every repository in `engine/src/core` reads and writes through. */
  db: EngineDrizzle;
  /** Closes the connection; safe to call twice. */
  close: () => void;
}

/**
 * Folder names that mean the database is inside a file-sync client. A synced SQLite file is copied mid-write
 * and corrupts, so the engine refuses to start there and asks the user to choose a local folder.
 */
export const SYNCED_FOLDER_MARKERS = [
  "onedrive",
  "icloud drive",
  "iclouddrive",
  "clouddocs",
  "dropbox",
  "google drive",
  "my drive",
] as const;

/** The error a synced-folder refusal raises; it names the marker so Settings can explain the fix. */
export class SyncedFolderError extends Error {
  readonly marker: string;

  constructor(marker: string, path: string) {
    super(
      `the database path ${path} is inside a synced folder (${marker}); choose a local folder instead`,
    );
    this.name = "SyncedFolderError";
    this.marker = marker;
  }
}

/**
 * Finds the synced-folder marker in a path, if any.
 * @param path The proposed database path.
 * @returns The marker that matched, or null when the path is local.
 */
export function findSyncedFolderMarker(path: string): string | null {
  const segments = path.toLowerCase().split(/[\\/]+/u);

  for (const segment of segments) {
    for (const marker of SYNCED_FOLDER_MARKERS) {
      if (segment.includes(marker)) {
        return marker;
      }
    }
  }

  return null;
}

/**
 * Refuses a database path inside OneDrive, iCloud Drive, Dropbox or Google Drive (§14.1).
 * @param path The proposed database path.
 * @throws {SyncedFolderError} When the path sits inside a synced folder.
 */
export function assertNotSyncedFolder(path: string): void {
  const marker = findSyncedFolderMarker(path);

  if (marker !== null) {
    throw new SyncedFolderError(marker, path);
  }
}

/**
 * Applies the pragmas every engine connection needs.
 * @param sqlite The open handle.
 */
export function applyEnginePragmas(sqlite: Database): void {
  sqlite.run("PRAGMA journal_mode = WAL;");
  sqlite.run("PRAGMA synchronous = FULL;");
  sqlite.run("PRAGMA foreign_keys = ON;");
  sqlite.run("PRAGMA busy_timeout = 5000;");
}

/**
 * Opens the desktop database, creating the folder and file when they do not exist yet.
 * @param path The database file path.
 * @returns The open database.
 * @throws {SyncedFolderError} When the path is inside a synced folder.
 */
export function openEngineDatabase(path: string): EngineDatabase {
  assertNotSyncedFolder(path);

  const folder = dirname(path);

  if (!existsSync(folder)) {
    mkdirSync(folder, { recursive: true });
  }

  const sqlite = new Database(path, { create: true });

  applyEnginePragmas(sqlite);

  const db = drizzle(sqlite, { schema: desktopSchema });

  return {
    path,
    sqlite,
    db,
    close: () => {
      sqlite.close();
    },
  };
}
