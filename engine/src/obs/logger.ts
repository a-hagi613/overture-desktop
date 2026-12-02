/**
 * NDJSON engine logs with seven-day rotation and a hard redaction rule (`docs/SPEC.md` §16, §17).
 *
 * Log lines carry event names, ids, states, counts and HMACs. They never carry an answer value, resume text,
 * password, token or mail body: a field whose name says it holds one is replaced before the line is written, and
 * the diagnostics bundle reads its log sample through the same function.
 */

import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
} from "node:fs";
import { join } from "node:path";

import type { Clock } from "../core/clock.ts";

/** The seven days §17 keeps. */
export const LOG_RETENTION_DAYS = 7;

/** One scalar log value; objects and arrays are refused at the type level so nothing nested leaks. */
export type LogValue = string | number | boolean | null;

/** Extra fields on one log line. */
export type LogFields = Readonly<Record<string, LogValue>>;

/** The levels the engine writes. */
export type LogLevel = "info" | "warn" | "error";

/** One parsed line, returned by `readRecent` for the diagnostics bundle. */
export interface LogLine {
  at: string;
  level: string;
  event: string;
}

/** The logger surface the engine entry point and the routes share. */
export interface Logger {
  info: (event: string, fields?: LogFields) => void;
  warn: (event: string, fields?: LogFields) => void;
  error: (event: string, fields?: LogFields) => void;
  /** The current day's file path. */
  currentFile: () => string;
  /** Reads up to `limit` recent raw lines, newest last. */
  readRecent: (limit: number) => string[];
}

/** The logger's inputs. */
export interface LoggerOptions {
  directory: string;
  clock: Clock;
  /** Defaults to the current process; tests pass a fixed one. */
  retentionDays?: number;
  /** File-name prefix; defaults to `engine`. */
  prefix?: string;
}

/** Field names whose value never reaches a log line, whatever the caller passes. */
export const SENSITIVE_FIELD_NAMES = [
  "value",
  "values",
  "answer",
  "answers",
  "body",
  "password",
  "apppassword",
  "app_password",
  "token",
  "apitoken",
  "api_token",
  "dbkey",
  "db_key",
  "resume",
  "resumetext",
  "resume_text",
  "mailbody",
  "mail_body",
  "content",
  "secret",
  "authorization",
] as const;

const REDACTED = "[redacted]";

function isSensitiveField(name: string): boolean {
  const normalized = name.toLowerCase();

  return SENSITIVE_FIELD_NAMES.some(
    (sensitive) =>
      normalized === sensitive ||
      normalized.endsWith(`_${sensitive}`) ||
      normalized.endsWith(sensitive),
  );
}

/**
 * Removes sensitive fields from a flat record before it can be logged.
 * @param fields The caller's fields.
 * @returns The same fields with any sensitive value replaced by `[redacted]`.
 */
export function redactLogFields(fields: LogFields): LogFields {
  const entries: (readonly [string, LogValue])[] = [];

  for (const [key, value] of Object.entries(fields)) {
    entries.push([key, isSensitiveField(key) ? REDACTED : value]);
  }

  return Object.fromEntries(entries);
}

function dayKey(at: Date): string {
  return at.toISOString().slice(0, 10);
}

function fileName(prefix: string, day: string): string {
  return `${prefix}-${day}.ndjson`;
}

/**
 * Builds the logger.
 * @param options The directory, clock and retention.
 * @returns The logger.
 */
export function createLogger(options: LoggerOptions): Logger {
  const retentionDays = options.retentionDays ?? LOG_RETENTION_DAYS;
  const prefix = options.prefix ?? "engine";

  if (!existsSync(options.directory)) {
    mkdirSync(options.directory, { recursive: true });
  }

  const currentFile = (): string =>
    join(options.directory, fileName(prefix, dayKey(options.clock.now())));

  const prune = (): void => {
    const oldestKept = new Date(
      options.clock.now().getTime() - retentionDays * 24 * 60 * 60 * 1000,
    );

    const keptDay = dayKey(oldestKept);

    for (const entry of readdirSync(options.directory)) {
      if (!entry.startsWith(`${prefix}-`) || !entry.endsWith(".ndjson")) {
        continue;
      }

      const day = entry.slice(prefix.length + 1, -".ndjson".length);

      if (day < keptDay) {
        rmSync(join(options.directory, entry), { force: true });
      }
    }
  };

  const write = (
    level: LogLevel,
    event: string,
    fields: LogFields = {},
  ): void => {
    prune();

    const record = {
      at: options.clock.now().toISOString(),
      level,
      event,
      ...redactLogFields(fields),
    };

    appendFileSync(currentFile(), `${JSON.stringify(record)}\n`, "utf8");
  };

  return {
    info: (event, fields) => write("info", event, fields),
    warn: (event, fields) => write("warn", event, fields),
    error: (event, fields) => write("error", event, fields),
    currentFile,
    readRecent: (limit) => {
      const file = currentFile();

      if (!existsSync(file)) {
        return [];
      }

      const lines = readFileSync(file, "utf8")
        .split("\n")
        .filter((line) => line.length > 0);

      return lines.slice(Math.max(lines.length - limit, 0));
    },
  };
}
