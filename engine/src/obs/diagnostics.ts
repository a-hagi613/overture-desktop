/**
 * The redacted diagnostics bundle (`docs/SPEC.md` §16, §17).
 *
 * The bundle is built from an allowlist, never by deleting fields from a full dump. It carries ids, states,
 * counts, kinds and metrics; company, title and place are replaced with stable pseudonyms; answer values,
 * document bodies, fact values, passwords, tokens and mail text are never read into the bundle at all. The
 * manifest names everything that was left out, and screenshots or traces are listed only when the user ticks the
 * request flags.
 */

import { randomUUID } from "node:crypto";

import { z } from "zod";

import type { DiagnosticsRequest } from "@overture/shared/api";
import { artifacts } from "@overture/shared/db/desktop-schema";
import type { ApplicationService } from "../core/applications.ts";
import type { Clock } from "../core/clock.ts";
import type { EngineStore } from "../core/store.ts";
import type { EngineDatabase } from "../db/open.ts";
import type { HealthService } from "./health.ts";
import type { Logger } from "./logger.ts";

/** One application as the bundle may show it: ids, states and pseudonyms, no answer value. */
export interface DiagnosticsApplication {
  id: string;
  state: string;
  ats: string;
  company: string;
  title: string;
  place: string | null;
  score: number | null;
  answers: {
    fieldId: string;
    label: string;
    source: string;
    flagged: boolean;
  }[];
  documents: { kind: string }[];
  timeline: { at: string; kind: string; summary: string | null }[];
}

/** The whole bundle. Every field is safe to attach to an issue. */
export interface DiagnosticsBundle {
  bundleId: string;
  createdAt: string;
  engine: {
    version: string;
    timeZone: string;
    health: ReturnType<HealthService["snapshot"]>;
    browser: string;
  };
  settings: {
    dailyLimitEnabled: boolean;
    dailyLimit: number;
    keepAwake: boolean;
    timeZone: string;
  };
  applications: DiagnosticsApplication[];
  removed: string[];
  pseudonyms: { value: string; pseudonym: string }[];
  attachments: { kind: string; bytes: number; included: boolean }[];
  logSample: { at: string; level: string; event: string }[];
}

/** The collaborators the bundle needs. */
export interface DiagnosticsDependencies {
  database: EngineDatabase;
  applications: ApplicationService;
  store: EngineStore;
  health: HealthService;
  logger: Logger;
  clock: Clock;
  version: string;
  timeZone: string;
}

/** What every bundle always removes, with the reason a reader needs. */
export const DIAGNOSTICS_REMOVED = [
  "answers.value (typed into applications)",
  "documents.body (cover letters and dossiers)",
  "facts.value (personal facts and question-bank values)",
  "ats_accounts.password",
  "mail_account.app_password",
  "events.data answer content (only ids, states and reasons are kept)",
  "mail bodies",
  "apply_url and file paths (they carry employer and user names)",
  "tokens, API keys and database keys",
] as const;

function pseudonymizer(): (value: string, prefix: string) => string {
  const seen = new Map<string, string>();

  return (value, prefix) => {
    const existing = seen.get(`${prefix}:${value}`);

    if (existing !== undefined) {
      return existing;
    }

    const created = `${prefix}_${String(seen.size + 1)}`;

    seen.set(`${prefix}:${value}`, created);

    return created;
  };
}

const LogLineSchema = z.object({
  at: z.string(),
  level: z.string(),
  event: z.string(),
});

type LogLine = z.output<typeof LogLineSchema>;

function parseLogLine(line: string): LogLine | null {
  let raw: unknown;

  try {
    raw = JSON.parse(line);
  } catch (error) {
    if (error instanceof SyntaxError) {
      return null;
    }

    throw error;
  }

  const parsed = LogLineSchema.safeParse(raw);

  return parsed.success ? parsed.data : null;
}

/**
 * Builds the redacted bundle.
 * @param dependencies The services the bundle reads through.
 * @param request Which optional attachments the user allowed.
 * @returns The bundle, safe to write to a file or attach to an issue.
 */
export function buildDiagnosticsBundle(
  dependencies: DiagnosticsDependencies,
  request: DiagnosticsRequest,
): DiagnosticsBundle {
  const pseudo = pseudonymizer();
  const settings = dependencies.store.getSettings();
  const summaries = dependencies.applications.list();

  const applications = summaries.map((summary): DiagnosticsApplication => {
    const detail = dependencies.applications.detail(summary.id);

    return {
      id: detail.id,
      state: detail.state,
      ats: detail.ats,
      company: pseudo(detail.company, "company"),
      title: pseudo(detail.title, "role"),
      place: detail.place === null ? null : pseudo(detail.place, "place"),
      score: detail.score,
      answers: detail.answers.map((answer) => ({
        fieldId: answer.fieldId,
        label: answer.label,
        source: answer.source,
        flagged: answer.flagged,
      })),
      documents: detail.documents.map((document) => ({ kind: document.kind })),
      timeline: detail.timeline.map((event) => ({
        at: event.at,
        kind: event.kind,
        summary: event.summary,
      })),
    };
  });

  const artifactRows = dependencies.database.db.select().from(artifacts).all();

  return {
    bundleId: `diag_${randomUUID()}`,
    createdAt: dependencies.clock.now().toISOString(),
    engine: {
      version: dependencies.version,
      timeZone: dependencies.timeZone,
      health: dependencies.health.snapshot(),
      browser: "closed",
    },
    settings: {
      dailyLimitEnabled: settings.dailyLimitEnabled,
      dailyLimit: settings.dailyLimit,
      keepAwake: settings.keepAwake,
      timeZone: settings.timeZone,
    },
    applications,
    removed: [
      ...DIAGNOSTICS_REMOVED,
      ...(request.includeScreenshots ? [] : ["screenshots (not requested)"]),
      ...(request.includeTrace ? [] : ["Playwright traces (not requested)"]),
    ],
    pseudonyms: [],
    attachments: artifactRows.map((artifact) => ({
      kind: artifact.kind,
      bytes: artifact.bytes,
      included:
        artifact.kind === "trace"
          ? request.includeTrace
          : request.includeScreenshots,
    })),
    logSample: dependencies.logger
      .readRecent(200)
      .map((line) => parseLogLine(line))
      .filter((line) => line !== null),
  };
}
