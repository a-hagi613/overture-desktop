import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  assertNotSyncedFolder,
  findSyncedFolderMarker,
  openEngineDatabase,
  SyncedFolderError,
} from "../../engine/src/db/open.ts";
import {
  migrateEngineDatabase,
  MigrationsNotFoundError,
  resolveMigrationsFolder,
} from "../../engine/src/db/migrations.ts";

const temporaryDirectories: string[] = [];

function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), "overture-db-test-"));

  temporaryDirectories.push(directory);

  return directory;
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

interface PragmaRow {
  journal_mode: string;
}

interface SynchronousRow {
  synchronous: number;
}

interface ForeignKeysRow {
  foreign_keys: number;
}

interface TableRow {
  name: string;
}

describe("§14.1 desktop database pragmas", () => {
  test("opens WAL with synchronous=FULL and foreign keys on", () => {
    const database = openEngineDatabase(
      join(temporaryDirectory(), "engine.db"),
    );

    try {
      const journal = database.sqlite
        .query<PragmaRow, []>("PRAGMA journal_mode")
        .get();

      const synchronous = database.sqlite
        .query<SynchronousRow, []>("PRAGMA synchronous")
        .get();

      const foreignKeys = database.sqlite
        .query<ForeignKeysRow, []>("PRAGMA foreign_keys")
        .get();

      expect(journal?.journal_mode).toBe("wal");
      expect(synchronous?.synchronous).toBe(2);
      expect(foreignKeys?.foreign_keys).toBe(1);
    } finally {
      database.close();
    }
  });

  test("enforces the one-application-per-job foreign key", () => {
    const database = openEngineDatabase(
      join(temporaryDirectory(), "engine.db"),
    );

    try {
      migrateEngineDatabase(database);
      database.sqlite.run(
        "INSERT INTO companies (id, domain, name) VALUES ('c1', 'a.example.test', 'A')",
      );
      database.sqlite.run(
        "INSERT INTO jobs (id, ats, tenant, posting_id, apply_url, company_id, title, first_seen_at) VALUES ('j1', 'greenhouse', 't', 'p', 'https://example.test', 'c1', 'Role', '2026-12-01T00:00:00Z')",
      );
      database.sqlite.run(
        "INSERT INTO applications (id, job_id, state, state_changed_at, attempt) VALUES ('a1', 'j1', 'ready', '2026-12-01T00:00:00Z', 0)",
      );

      expect(() =>
        database.sqlite.run(
          "INSERT INTO applications (id, job_id, state, state_changed_at, attempt) VALUES ('a2', 'j1', 'ready', '2026-12-01T00:00:00Z', 0)",
        ),
      ).toThrow();
    } finally {
      database.close();
    }
  });
});

describe("§14.1 synced-folder guard", () => {
  test("names every sync client the spec refuses", () => {
    const paths = [
      "Users/ada/OneDrive/Overture/engine.db",
      "Users/ada/Library/Mobile Documents/com~apple~CloudDocs/Overture/engine.db",
      "Users/ada/Dropbox/Overture/engine.db",
      "Users/ada/Google Drive/My Drive/Overture/engine.db",
      String.raw`C:\Users\ada\OneDrive\Overture\engine.db`,
    ];

    for (const path of paths) {
      expect(findSyncedFolderMarker(path)).not.toBeNull();
      expect(() => assertNotSyncedFolder(path)).toThrow(SyncedFolderError);
    }
  });

  test("allows an ordinary local folder", () => {
    expect(
      findSyncedFolderMarker("home/ada/.local/share/overture/engine.db"),
    ).toBeNull();
    expect(() =>
      assertNotSyncedFolder("home/ada/.local/share/overture/engine.db"),
    ).not.toThrow();
  });

  test("refuses to create a database inside a synced folder", () => {
    const directory = temporaryDirectory();
    const path = join(directory, "Dropbox", "Overture", "engine.db");

    expect(() => openEngineDatabase(path)).toThrow(SyncedFolderError);
  });
});

describe("§14.1 Drizzle migrations", () => {
  test("applies the generated migration and creates every table", () => {
    const database = openEngineDatabase(
      join(temporaryDirectory(), "engine.db"),
    );

    try {
      const folder = migrateEngineDatabase(database);

      expect(folder.endsWith("drizzle")).toBe(true);

      const tables = database.sqlite
        .query<TableRow, []>(
          "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
        )
        .all()
        .map((row) => row.name);

      for (const expected of [
        "settings",
        "search_profiles",
        "postings",
        "jobs",
        "companies",
        "applications",
        "events",
        "facts",
        "questions",
        "application_answers",
        "documents",
        "ats_accounts",
        "mail_account",
        "artifacts",
        "pacing",
        "plan_cache",
        "user_resumes",
      ]) {
        expect(tables).toContain(expected);
      }
    } finally {
      database.close();
    }
  });

  test("is idempotent across restarts", () => {
    const path = join(temporaryDirectory(), "engine.db");
    const first = openEngineDatabase(path);

    migrateEngineDatabase(first);
    first.close();

    const second = openEngineDatabase(path);

    try {
      expect(() => migrateEngineDatabase(second)).not.toThrow();
    } finally {
      second.close();
    }
  });

  test("resolves the packaged folder before the development checkout", () => {
    const executableDir = temporaryDirectory();
    const developmentDir = temporaryDirectory();
    const packaged = join(executableDir, "drizzle");

    mkdirSync(join(packaged, "meta"), { recursive: true });
    mkdirSync(join(developmentDir, "meta"), { recursive: true });
    writeFileSync(join(packaged, "meta", "_journal.json"), "{}");
    writeFileSync(join(developmentDir, "meta", "_journal.json"), "{}");

    expect(resolveMigrationsFolder({ executableDir, developmentDir })).toBe(
      packaged,
    );
  });

  test("falls back to the development folder and reports when neither exists", () => {
    const emptyExecutable = temporaryDirectory();

    expect(
      resolveMigrationsFolder({ executableDir: emptyExecutable }).endsWith(
        join("engine", "drizzle"),
      ),
    ).toBe(true);

    expect(() =>
      resolveMigrationsFolder({
        executableDir: temporaryDirectory(),
        developmentDir: temporaryDirectory(),
      }),
    ).toThrow(MigrationsNotFoundError);
  });
});
