/**
 * The Health screen's data shaping (issue #182): the engine answer turned into plain rows and sentences.
 *
 * Kept apart from the JSX (`health-surface.tsx`) so the mapping is unit-tested and the Fast Refresh boundary stays
 * a single component file. The old desktop route read the same `GET /api/v1/health` fields.
 */

import type { HealthResponse } from "@overture/shared";

import { healthCopy, healthStatusCopy } from "./copy.ts";

/** One row of the engine-check table. */
export interface HealthCheckRow {
  /** Stable row identity. */
  id: string;
  /** The check's plain name. */
  check: string;
  /** What the engine reports for it. */
  status: string;
  /** Which badge tone the answer deserves. */
  tone: "ok" | "need" | "secondary";
}

/** A diagnostics bundle note: a ready bundle, or the failure to say out loud. */
export interface HealthDiagnosticsNote {
  failed: boolean;
  text: string;
}

/** The AI pause line, when AI work is paused. */
export interface HealthAiPause {
  detail: string;
  title: string;
  tone: "need";
}

function databaseLabel(database: HealthResponse["database"]): string {
  switch (database) {
    case "ok": {
      return healthStatusCopy.databaseOk;
    }

    case "locked": {
      return healthStatusCopy.databaseLocked;
    }

    default: {
      return healthStatusCopy.databaseError;
    }
  }
}

function browserLabel(browser: HealthResponse["browser"]): string {
  switch (browser) {
    case "ready": {
      return healthStatusCopy.browserReady;
    }

    case "closed": {
      return healthStatusCopy.browserClosed;
    }

    default: {
      return healthStatusCopy.browserError;
    }
  }
}

function aiStatusLabel(status: HealthResponse["aiStatus"]): string {
  switch (status) {
    case "paused_budget": {
      return healthStatusCopy.aiPausedBudget;
    }

    case "paused_testing_cap": {
      return healthStatusCopy.aiPausedTestingCap;
    }

    default: {
      return healthStatusCopy.aiOk;
    }
  }
}

/**
 * @param report The engine's health answer.
 * @returns The one sentence that says why AI work paused, or null while it runs.
 */
export function aiPauseOf(report: HealthResponse): HealthAiPause | null {
  if (report.aiStatus === "paused_budget") {
    return {
      detail: healthStatusCopy.aiPauseBudgetDetail,
      title: healthStatusCopy.aiPauseBudgetTitle,
      tone: "need",
    };
  }

  if (report.aiStatus === "paused_testing_cap") {
    return {
      detail: healthStatusCopy.aiPauseTestingDetail,
      title: healthStatusCopy.aiPauseTestingTitle,
      tone: "need",
    };
  }

  return null;
}

/**
 * Formats an uptime in seconds as a plain, short duration.
 * @param totalSeconds The engine's reported uptime.
 * @returns A duration such as `45 s`, `1 min`, `1 h 1 min` or `1 day 1 h`.
 */
export function formatUptime(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));

  if (seconds < 60) {
    return `${String(seconds)} s`;
  }

  const minutes = Math.floor(seconds / 60);

  if (minutes < 60) {
    return `${String(minutes)} min`;
  }

  const hours = Math.floor(minutes / 60);
  const restMinutes = minutes % 60;

  if (hours < 24) {
    return restMinutes === 0
      ? `${String(hours)} h`
      : `${String(hours)} h ${String(restMinutes)} min`;
  }

  const days = Math.floor(hours / 24);
  const restHours = hours % 24;
  const dayLabel = days === 1 ? "1 day" : `${String(days)} days`;

  return restHours === 0 ? dayLabel : `${dayLabel} ${String(restHours)} h`;
}

/**
 * @param report The engine's health answer.
 * @returns One table row per check the answer carries.
 */
export function healthCheckRows(report: HealthResponse): HealthCheckRow[] {
  const aiOk = (report.aiStatus ?? "ok") === "ok";

  return [
    {
      check: healthCopy.engineRow,
      id: "engine",
      status: report.ok ? healthCopy.ok : healthCopy.notOk,
      tone: report.ok ? "ok" : "need",
    },
    {
      check: healthCopy.databaseMetric,
      id: "database",
      status: databaseLabel(report.database),
      tone: report.database === "ok" ? "ok" : "need",
    },
    {
      check: healthCopy.browserRow,
      id: "browser",
      status: browserLabel(report.browser),
      tone: report.browser === "ready" ? "ok" : "need",
    },
    {
      check: healthCopy.aiRow,
      id: "ai",
      status: aiStatusLabel(report.aiStatus),
      tone: aiOk ? "ok" : "need",
    },
    {
      check: healthCopy.versionRow,
      id: "version",
      status: report.version,
      tone: "secondary",
    },
    {
      check: healthCopy.lastPollRow,
      id: "last-poll",
      status: report.lastFreehirePollAt ?? healthCopy.neverPolled,
      tone: "secondary",
    },
    {
      check: healthCopy.uptimeRow,
      id: "uptime",
      status: formatUptime(report.uptimeSeconds),
      tone: "secondary",
    },
  ];
}
