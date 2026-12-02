import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import type { HealthResponse } from "@overture/shared";

import { HealthSurface } from "./health-surface.tsx";
import { aiPauseOf, formatUptime, healthCheckRows } from "./health-report.ts";

const report: HealthResponse = {
  ok: true,
  version: "1.4.2",
  uptimeSeconds: 90_000,
  database: "ok",
  browser: "ready",
  lastFreehirePollAt: "2026-12-02T12:00:00.000Z",
  aiStatus: "ok",
};

describe("Health surface", () => {
  test("renders every engine check the health route answers with", () => {
    const html = renderToStaticMarkup(
      <HealthSurface
        diagnosticsBusy={false}
        diagnosticsNote={null}
        onCreateDiagnostics={() => undefined}
        report={report}
      />,
    );

    expect(html).toContain("Health");
    expect(html).toContain("1.4.2");
    expect(html).toContain("1 day 1 h");
    expect(html).toContain("2026-12-02T12:00:00.000Z");

    const rowKeys = new Set(
      [...html.matchAll(/data-table-row="(?<key>[^"]+)"/gu)].map(
        (match) => match.groups?.["key"],
      ),
    );

    expect(rowKeys.size).toBe(7);
    expect(html).toContain("Last job poll");
    expect(html).not.toContain("AI work is paused");
  });

  test("says plainly why AI work is paused", () => {
    const html = renderToStaticMarkup(
      <HealthSurface
        diagnosticsBusy={false}
        diagnosticsNote={null}
        onCreateDiagnostics={() => undefined}
        report={{ ...report, aiStatus: "paused_testing_cap" }}
      />,
    );

    expect(html).toContain("AI work is paused: the testing limit is reached.");
    expect(html).toContain(
      "Preparation resumes when the testing limit resets.",
    );
  });

  test("shows the diagnostics bundle the engine made", () => {
    const html = renderToStaticMarkup(
      <HealthSurface
        diagnosticsBusy={false}
        diagnosticsNote={{ failed: false, text: "Bundle bundle-42 is ready." }}
        onCreateDiagnostics={() => undefined}
        report={report}
      />,
    );

    expect(html).toContain("Make diagnostics bundle");
    expect(html).toContain("Bundle bundle-42 is ready.");
  });

  test("reports a diagnostics failure as an alert", () => {
    const html = renderToStaticMarkup(
      <HealthSurface
        diagnosticsBusy={false}
        diagnosticsNote={{
          failed: true,
          text: "The bundle could not be made.",
        }}
        onCreateDiagnostics={() => undefined}
        report={report}
      />,
    );

    expect(html).toContain('role="alert"');
    expect(html).toContain("The bundle could not be made.");
  });
});

describe("Health labels", () => {
  test("describes each database and browser state in words", () => {
    expect(healthCheckRows({ ...report, database: "locked" })[1]?.status).toBe(
      "Busy (database locked)",
    );
    expect(healthCheckRows({ ...report, browser: "closed" })[2]?.status).toBe(
      "Closed",
    );
  });

  test("maps a paused AI status to the need tone and a working one to none", () => {
    expect(aiPauseOf({ ...report, aiStatus: "paused_budget" })?.tone).toBe(
      "need",
    );
    expect(aiPauseOf(report)).toBeNull();
    expect(aiPauseOf({ ...report, aiStatus: undefined })).toBeNull();
  });

  test("formats uptime on the plain-language scale", () => {
    expect(formatUptime(45)).toBe("45 s");
    expect(formatUptime(90)).toBe("1 min");
    expect(formatUptime(3660)).toBe("1 h 1 min");
    expect(formatUptime(90_000)).toBe("1 day 1 h");
  });
});
