/**
 * The desktop SQLite schema (`docs/SPEC.md` §14.1), served by `bun:sqlite` through Drizzle.
 *
 * Every table lives in the user's database on their computer. Columns marked 🔒 are encrypted per value with
 * AES-256-GCM (random nonce, row id as additional data) and are listed in `ENCRYPTED_COLUMNS` so the key
 * manager, the diagnostics bundle and the migration guard all read one list.
 *
 * Timestamps are ISO-8601 UTC strings; JSON columns hold serialised values parsed by the `/shared` Zod
 * schemas at their boundary, never by ad-hoc casts.
 */

import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const searchProfiles = sqliteTable("search_profiles", {
  id: text("id").primaryKey(),
  titles: text("titles").notNull(),
  places: text("places").notNull(),
  backfillDays: integer("backfill_days").notNull().default(7),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const companies = sqliteTable(
  "companies",
  {
    id: text("id").primaryKey(),
    domain: text("domain").notNull(),
    name: text("name").notNull(),
  },
  (table) => [uniqueIndex("companies_domain_unique").on(table.domain)],
);

export const jobs = sqliteTable(
  "jobs",
  {
    id: text("id").primaryKey(),
    ats: text("ats").notNull(),
    tenant: text("tenant").notNull(),
    postingId: text("posting_id").notNull(),
    applyUrl: text("apply_url").notNull(),
    companyId: text("company_id"),
    title: text("title").notNull(),
    place: text("place"),
    firstSeenAt: text("first_seen_at").notNull(),
    closedAt: text("closed_at"),
  },
  (table) => [
    uniqueIndex("jobs_identity_unique").on(
      table.ats,
      table.tenant,
      table.postingId,
    ),
  ],
);

export const postings = sqliteTable(
  "postings",
  {
    id: text("id").primaryKey(),
    sourceSlug: text("source_slug").notNull(),
    fetchedAt: text("fetched_at").notNull(),
    postedAt: text("posted_at"),
    raw: text("raw").notNull(),
    jobId: text("job_id").references(() => jobs.id),
  },
  (table) => [index("postings_job_id_index").on(table.jobId)],
);

export const applications = sqliteTable(
  "applications",
  {
    id: text("id").primaryKey(),
    jobId: text("job_id")
      .notNull()
      .references(() => jobs.id),
    state: text("state").notNull(),
    stateChangedAt: text("state_changed_at").notNull(),
    score: integer("score"),
    approvedAt: text("approved_at"),
    approvedHash: text("approved_hash"),
    submittedAt: text("submitted_at"),
    needsYouReason: text("needs_you_reason"),
    attempt: integer("attempt").notNull().default(0),
  },
  (table) => [
    uniqueIndex("applications_job_unique").on(table.jobId),
    index("applications_state_index").on(table.state, table.stateChangedAt),
  ],
);

export const events = sqliteTable(
  "events",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    applicationId: text("application_id").references(() => applications.id),
    at: text("at").notNull(),
    kind: text("kind").notNull(),
    data: text("data").notNull(),
  },
  (table) => [
    index("events_application_index").on(table.applicationId, table.at),
  ],
);

export const facts = sqliteTable("facts", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  source: text("source").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const questions = sqliteTable("questions", {
  textHmac: text("text_hmac").primaryKey(),
  kind: text("kind").notNull(),
  factKey: text("fact_key"),
});

export const applicationAnswers = sqliteTable(
  "application_answers",
  {
    id: text("id").primaryKey(),
    applicationId: text("application_id")
      .notNull()
      .references(() => applications.id),
    fieldId: text("field_id").notNull(),
    label: text("label").notNull(),
    value: text("value").notNull(),
    source: text("source").notNull(),
    flagged: integer("flagged", { mode: "boolean" }).notNull().default(false),
    required: integer("required", { mode: "boolean" }).notNull().default(false),
    /** `file` for an upload field, so the card asks for an upload instead of showing a text box. */
    fieldType: text("field_type"),
  },
  (table) => [
    uniqueIndex("application_answers_field_unique").on(
      table.applicationId,
      table.fieldId,
    ),
  ],
);

export const documents = sqliteTable(
  "documents",
  {
    id: text("id").primaryKey(),
    applicationId: text("application_id")
      .notNull()
      .references(() => applications.id),
    kind: text("kind").notNull(),
    body: text("body").notNull(),
    citations: text("citations").notNull(),
  },
  (table) => [
    uniqueIndex("documents_application_kind_unique").on(
      table.applicationId,
      table.kind,
    ),
  ],
);

export const atsAccounts = sqliteTable(
  "ats_accounts",
  {
    id: text("id").primaryKey(),
    ats: text("ats").notNull(),
    tenant: text("tenant").notNull(),
    email: text("email").notNull(),
    password: text("password").notNull(),
    createdAt: text("created_at").notNull(),
    lastLoginAt: text("last_login_at"),
  },
  (table) => [
    uniqueIndex("ats_accounts_identity_unique").on(table.ats, table.tenant),
  ],
);

export const mailAccount = sqliteTable("mail_account", {
  id: text("id").primaryKey(),
  host: text("host").notNull(),
  user: text("user").notNull(),
  appPassword: text("app_password").notNull(),
});

export const artifacts = sqliteTable("artifacts", {
  id: text("id").primaryKey(),
  applicationId: text("application_id")
    .notNull()
    .references(() => applications.id),
  kind: text("kind").notNull(),
  path: text("path").notNull(),
  bytes: integer("bytes").notNull(),
});

export const pacing = sqliteTable(
  "pacing",
  {
    scope: text("scope").notNull(),
    key: text("key").notNull(),
    lastSubmitAt: text("last_submit_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.scope, table.key] })],
);

export const planCache = sqliteTable("plan_cache", {
  formSignature: text("form_signature").primaryKey(),
  plan: text("plan").notNull(),
});

/**
 * The user's uploaded resume: its file name, the extracted text, and the numbered lines cover letters cite.
 * The text and lines are encrypted per value; the file name stays readable so the picker can list it, and it
 * never leaves the desktop or enters the diagnostics bundle.
 */
export const userResumes = sqliteTable("user_resumes", {
  id: text("id").primaryKey(),
  filename: text("filename").notNull(),
  extractedText: text("extracted_text").notNull(),
  linesJson: text("lines_json").notNull(),
  uploadedAt: text("uploaded_at").notNull(),
});

/** Every table of the desktop database, in creation order. */
export const DESKTOP_TABLES = [
  settings,
  searchProfiles,
  postings,
  jobs,
  companies,
  applications,
  events,
  facts,
  questions,
  applicationAnswers,
  documents,
  atsAccounts,
  mailAccount,
  artifacts,
  pacing,
  planCache,
  userResumes,
] as const;

/** One encrypted column: the table it lives in and the column name. */
export interface EncryptedColumn {
  table: string;
  column: string;
  /** Why the value is encrypted, in one line for the key manager's log. */
  reason: string;
}

/**
 * Every column marked 🔒 in §14.1. The key manager encrypts exactly these; a migration that adds a column to
 * this list must be reviewed as a key-schema change.
 */
export const ENCRYPTED_COLUMNS = [
  { table: "facts", column: "value", reason: "personal fact values" },
  {
    table: "application_answers",
    column: "value",
    reason: "answers typed into applications",
  },
  { table: "documents", column: "body", reason: "cover letters and dossiers" },
  {
    table: "ats_accounts",
    column: "email",
    reason: "the ATS tenant account's email address",
  },
  {
    table: "ats_accounts",
    column: "password",
    reason: "generated ATS account passwords",
  },
  {
    table: "mail_account",
    column: "app_password",
    reason: "mailbox app password",
  },
  {
    table: "mail_account",
    column: "host",
    reason: "the mailbox server the user connected",
  },
  {
    table: "mail_account",
    column: "user",
    reason: "the user's mailbox address",
  },
  {
    table: "user_resumes",
    column: "extracted_text",
    reason: "resume text, which holds personal history",
  },
  {
    table: "user_resumes",
    column: "filename",
    reason: "the uploaded resume's file name",
  },
  {
    table: "user_resumes",
    column: "lines_json",
    reason: "resume lines cited in cover letters",
  },
] as const satisfies readonly EncryptedColumn[];
