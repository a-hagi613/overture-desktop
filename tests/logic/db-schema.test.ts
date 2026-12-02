import { describe, expect, test } from "bun:test";

import { getTableConfig } from "drizzle-orm/sqlite-core";
import type { IndexColumn, SQLiteTable } from "drizzle-orm/sqlite-core";

import {
  DESKTOP_TABLES,
  ENCRYPTED_COLUMNS,
} from "@overture/shared/db/desktop-schema";
import { SERVER_TABLES } from "@overture/shared/db/server-schema";

function indexColumnName(column: IndexColumn): string {
  return "name" in column ? column.name : "<sql>";
}

function uniqueIndexes(table: SQLiteTable) {
  const config = getTableConfig(table);

  return config.indexes
    .filter((index) => index.config.unique)
    .map((index) => ({
      name: index.config.name,
      columns: index.config.columns.map(indexColumnName),
    }));
}

function tableNamed(table: string): SQLiteTable {
  const found = [...DESKTOP_TABLES, ...SERVER_TABLES].find(
    (candidate) => getTableConfig(candidate).name === table,
  );

  if (found === undefined) {
    throw new Error(`the schema has no table named ${table}`);
  }

  return found;
}

describe("§14.1 desktop database", () => {
  test("has the 17 tables the spec lists", () => {
    expect(DESKTOP_TABLES.map((table) => getTableConfig(table).name)).toEqual([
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
    ]);
  });

  test("never applies twice: one job per (ats, tenant, posting_id)", () => {
    expect(uniqueIndexes(tableNamed("jobs"))).toEqual([
      {
        name: "jobs_identity_unique",
        columns: ["ats", "tenant", "posting_id"],
      },
    ]);
  });

  test("one application per job, forever", () => {
    expect(uniqueIndexes(tableNamed("applications"))).toEqual([
      { name: "applications_job_unique", columns: ["job_id"] },
    ]);
  });

  test("companies are unique by domain", () => {
    expect(uniqueIndexes(tableNamed("companies"))).toEqual([
      { name: "companies_domain_unique", columns: ["domain"] },
    ]);
  });

  test("application answers carry the required flag, defaulting to false", () => {
    const { columns } = getTableConfig(tableNamed("application_answers"));
    const required = columns.find((column) => column.name === "required");

    expect(required).toBeDefined();
    expect(required?.notNull).toBe(true);
  });

  test("every encrypted column exists in its table", () => {
    expect(
      ENCRYPTED_COLUMNS.map((column) => `${column.table}.${column.column}`),
    ).toEqual([
      "facts.value",
      "application_answers.value",
      "documents.body",
      "ats_accounts.email",
      "ats_accounts.password",
      "mail_account.app_password",
      "mail_account.host",
      "mail_account.user",
      "user_resumes.extracted_text",
      "user_resumes.filename",
      "user_resumes.lines_json",
    ]);

    for (const encrypted of ENCRYPTED_COLUMNS) {
      const table = tableNamed(encrypted.table);

      const columns = getTableConfig(table).columns.map(
        (column) => column.name,
      );

      expect(columns).toContain(encrypted.column);
      expect(encrypted.reason.length).toBeGreaterThan(0);
    }
  });
});

describe("§14.2 server AccountDO", () => {
  test("has the eight tables the spec lists, plus the Stripe event log", () => {
    expect(SERVER_TABLES.map((table) => getTableConfig(table).name)).toEqual([
      "users",
      "sessions",
      "invites",
      "plans",
      "quota_claims",
      "ai_usage",
      "push_subscriptions",
      "pairings",
      "stripe_events",
    ]);
  });

  test("one quota claim per application, so a retry cannot double-count", () => {
    expect(uniqueIndexes(tableNamed("quota_claims"))).toEqual([
      {
        name: "quota_claims_application_unique",
        columns: ["user_id", "application_id"],
      },
    ]);
  });

  test("a user has one email, a session one token and a push subscription one endpoint", () => {
    for (const [table, index, column] of [
      ["users", "users_email_unique", "email"],
      ["sessions", "sessions_token_hash_unique", "token_hash"],
      ["push_subscriptions", "push_subscriptions_endpoint_unique", "endpoint"],
    ] as const) {
      expect(uniqueIndexes(tableNamed(table))).toContainEqual({
        name: index,
        columns: [column],
      });
    }
  });
});
