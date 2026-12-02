/**
 * The desktop Health screen's markup (issue #182).
 *
 * The old desktop Health route (`git show 493a56a:web/src/routes/health.tsx`) read the engine's
 * `GET /api/v1/health` and showed one label/value per check. This surface keeps that data and composes it from the
 * copied Overture primitives: `PageHeader`, `MetricStrip`, `Card` + `PanelHeader` + `Table`, `StatusStrip` and
 * `Button`. The data shaping lives in `health-report.ts`; the richer §17 metrics are named, not invented, because
 * the engine does not report `detail` yet.
 */

import type { ReactNode } from "react";

import type { HealthResponse } from "@overture/shared";

import { PageHeader } from "../components/page-header.tsx";
import { Badge } from "../components/ui/badge.tsx";
import { Button } from "../components/ui/button.tsx";
import { Card } from "../components/ui/card.tsx";
import { dsBody } from "../components/ui/ds.ts";
import { MetricStrip } from "../components/ui/metric-strip.tsx";
import type { MetricStripItem } from "../components/ui/metric-strip.tsx";
import { PanelHeader } from "../components/ui/panel-header.tsx";
import { StatusStrip } from "../components/ui/status-strip.tsx";
import { Table } from "../components/ui/table.tsx";
import type { TableColumn } from "../components/ui/table.tsx";
import { healthCopy } from "./copy.ts";
import type { HealthCheckRow, HealthDiagnosticsNote } from "./health-report.ts";
import { aiPauseOf, formatUptime, healthCheckRows } from "./health-report.ts";

function healthMetricItems(report: HealthResponse): MetricStripItem[] {
  return [
    {
      id: "engine",
      label: healthCopy.engineMetric,
      value: report.ok ? healthCopy.ok : healthCopy.notOk,
    },
    {
      id: "uptime",
      label: healthCopy.uptimeMetric,
      value: formatUptime(report.uptimeSeconds),
    },
    {
      id: "version",
      label: healthCopy.versionMetric,
      value: report.version,
    },
  ];
}

const healthColumns: TableColumn<HealthCheckRow>[] = [
  {
    header: healthCopy.checkColumn,
    isPrimary: true,
    key: "check",
    render: (row) => (
      <span className="text-sm font-semibold text-foreground">{row.check}</span>
    ),
    sortValue: (row) => row.check,
  },
  {
    header: healthCopy.statusColumn,
    key: "status",
    render: (row) => <Badge variant={row.tone}>{row.status}</Badge>,
  },
];

function diagnosticsNoteNode(note: HealthDiagnosticsNote | null): ReactNode {
  if (note === null) {
    return null;
  }

  if (note.failed) {
    return (
      <p className="text-sm font-semibold text-need" role="alert">
        {note.text}
      </p>
    );
  }

  return (
    <output aria-live="polite" className="block text-sm text-foreground">
      {note.text}
    </output>
  );
}

/**
 * The Health screen once the engine has answered.
 * @param props The engine's answer, the diagnostics mutation state and the bundle action.
 * @param props.diagnosticsBusy True while the bundle is being made.
 * @param props.diagnosticsNote The ready or failed bundle note, or null before the first request.
 * @param props.onCreateDiagnostics Starts a redacted diagnostics bundle.
 * @param props.report The engine's `GET /api/v1/health` answer.
 * @returns The composed Health screen.
 */
export function HealthSurface({
  diagnosticsBusy,
  diagnosticsNote,
  onCreateDiagnostics,
  report,
}: {
  diagnosticsBusy: boolean;
  diagnosticsNote: HealthDiagnosticsNote | null;
  onCreateDiagnostics: () => void;
  report: HealthResponse;
}) {
  const pause = aiPauseOf(report);

  return (
    <div className="flex flex-1 flex-col">
      <PageHeader lead={healthCopy.lead} titleNode={healthCopy.heading} />

      <MetricStrip
        ariaLabel={healthCopy.metricsLabel}
        className="mt-3"
        items={healthMetricItems(report)}
      />

      {pause === null ? null : (
        <StatusStrip
          ariaLabelledBy="health-ai-pause"
          className="mt-3 border-need/35 bg-need-soft/45"
          description={pause.detail}
          title={pause.title}
          titleId="health-ai-pause"
        />
      )}

      <Card ariaLabelledBy="health-checks" className="mt-3 overflow-hidden">
        <PanelHeader
          subtitle={healthCopy.checksSubtitle}
          title={healthCopy.checksTitle}
          titleId="health-checks"
        />
        <Table
          columns={healthColumns}
          label={healthCopy.checksTitle}
          rowKey={(row) => row.id}
          rows={healthCheckRows(report)}
          state="ready"
        />
      </Card>

      <Card
        ariaLabelledBy="health-diagnostics"
        className="mt-3 overflow-hidden"
      >
        <PanelHeader
          action={
            <Button
              ariaBusy={diagnosticsBusy}
              disabled={diagnosticsBusy}
              onClick={onCreateDiagnostics}
              size="sm"
              variant="outline"
            >
              {healthCopy.makeBundle}
            </Button>
          }
          subtitle={healthCopy.diagnosticsSubtitle}
          title={healthCopy.diagnosticsTitle}
          titleId="health-diagnostics"
        />
        <div className="space-y-2 px-4 py-4 sm:px-5">
          <p className={dsBody}>{healthCopy.diagnosticsBody}</p>
          {diagnosticsNoteNode(diagnosticsNote)}
        </div>
      </Card>

      <p className={`${dsBody} mt-3`}>{healthCopy.moreMetrics}</p>
    </div>
  );
}
