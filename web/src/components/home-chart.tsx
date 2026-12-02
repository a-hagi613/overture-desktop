import { BarChart3, TrendingUp } from "lucide-react";
import { useState } from "react";

import type { DashboardRange, DashboardRangeKey } from "@overture/shared";

import { copy } from "../lib/copy.ts";
import {
  HOME_RANGE_KEYS,
  HOME_RANGE_LABELS,
  isHomeRangeKey,
} from "../lib/home-bands.ts";
import { Card } from "./ui/card.tsx";
import { ChartArea } from "./ui/chart-area.tsx";
import { ChartBar } from "./ui/chart-bar.tsx";
import type { ChartDatum } from "./ui/chart-svg.tsx";
import { dsMetric } from "./ui/ds.ts";
import { PanelHeader } from "./ui/panel-header.tsx";
import { SegmentedControl } from "./ui/segmented-control.tsx";
import { SegmentedControlItem } from "./ui/segmented-control-item.tsx";

type ChartStyle = "area" | "bar";

/**
 * The subtitle a range's aria label reads, such as "Daily applications sent · Last 7 days".
 * @param rangeKey The selected range.
 * @returns The subtitle.
 */
function subtitleFor(rangeKey: DashboardRangeKey) {
  if (rangeKey === "30D") {
    return copy.home.chart.perDay30;
  }

  if (rangeKey === "90D") {
    return copy.home.chart.perDay90;
  }

  return copy.home.chart.perDay7;
}

/**
 * The axis label of one day: the weekday for a week, the day and month for longer ranges. The day key is the person's
 * own calendar day, so it is read at noon to keep it on that date in every zone.
 * @param day The local day, `YYYY-MM-DD`.
 * @param rangeKey The selected range.
 * @returns The label.
 */
function formatDayLabel(day: string, rangeKey: DashboardRangeKey) {
  const date = new Date(`${day}T12:00:00`);

  if (rangeKey === "7D") {
    return new Intl.DateTimeFormat(copy.home.dateLocale, {
      weekday: "short",
    }).format(date);
  }

  return new Intl.DateTimeFormat(copy.home.dateLocale, {
    day: "numeric",
    month: "short",
  }).format(date);
}

/**
 * The day with the most applications sent, for the footer's peak line.
 * @param points The chart's points.
 * @returns The peak point, or null for an empty range.
 */
function findPeakPoint(points: readonly ChartDatum[]) {
  let best: ChartDatum | null = null;

  for (const point of points) {
    if (best === null || point.value > best.value) {
      best = point;
    }
  }

  return best;
}

/**
 * The Applications sent chart: the total for the range, the line or bar of each day, and the average, peak and
 * confirmed counts underneath. Overture's replies and interviews are not stored on the desktop, so the footer shows
 * the confirmed count the engine does store.
 *
 * @param props The dashboard range, the selected range key and the range change handler.
 * @param props.onRangeChange Called with 7D, 30D or 90D when the person picks one.
 * @param props.range The range's days, oldest first.
 * @param props.rangeKey The range on screen.
 * @returns The chart card.
 */
export function HomeChart(props: {
  onRangeChange: (next: DashboardRangeKey) => void;
  range: DashboardRange;
  rangeKey: DashboardRangeKey;
}) {
  const { onRangeChange, range, rangeKey } = props;
  const [chartStyle, setChartStyle] = useState<ChartStyle>("area");
  const sent = range.points.reduce((sum, point) => sum + point.sent, 0);

  const confirmed = range.points.reduce(
    (sum, point) => sum + point.confirmed,
    0,
  );

  const subtitle = subtitleFor(rangeKey);

  const chartData: ChartDatum[] = range.points.map((point) => ({
    label: formatDayLabel(point.day, rangeKey),
    value: point.sent,
  }));

  const averageValue = chartData.length > 0 ? sent / chartData.length : 0;
  const averageText = chartData.length > 0 ? averageValue.toFixed(1) : "0";
  const peakPoint = findPeakPoint(chartData);

  const controls = (
    <>
      <SegmentedControl
        ariaLabel={copy.home.rangeLabel}
        onValueChange={(value) => {
          if (isHomeRangeKey(value)) {
            onRangeChange(value);
          }
        }}
        value={rangeKey}
      >
        {HOME_RANGE_KEYS.map((key) => (
          <SegmentedControlItem key={key} value={key}>
            {HOME_RANGE_LABELS[key]}
          </SegmentedControlItem>
        ))}
      </SegmentedControl>
      <SegmentedControl
        ariaLabel={copy.home.chart.styleLabel}
        onValueChange={(value) => {
          if (value === "area" || value === "bar") {
            setChartStyle(value);
          }
        }}
        value={chartStyle}
      >
        <SegmentedControlItem className="gap-1.5 px-2.5" value="area">
          <TrendingUp aria-hidden="true" size={14} />
          <span>{copy.home.chart.areaLabel}</span>
        </SegmentedControlItem>
        <SegmentedControlItem className="gap-1.5 px-2.5" value="bar">
          <BarChart3 aria-hidden="true" size={14} />
          <span>{copy.home.chart.barLabel}</span>
        </SegmentedControlItem>
      </SegmentedControl>
    </>
  );

  return (
    <Card
      ariaLabelledBy="home-chart"
      className="mt-3 flex min-h-52 flex-1 flex-col overflow-hidden"
      testId="home-chart"
    >
      <PanelHeader
        action={controls}
        className="py-2.5"
        title={copy.home.chart.title}
        titleId="home-chart"
      />

      <div className="flex flex-1 flex-col px-4 py-3 sm:px-5 sm:py-3.5">
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-baseline gap-2">
            <span className={dsMetric}>{String(sent)}</span>
            <span className="text-sm font-medium text-muted-foreground">
              {copy.home.chart.applicationsLabel(sent)}
            </span>
          </div>
          <span className="text-xs font-medium text-muted-foreground">
            {copy.home.chart.cadenceDaily}
          </span>
        </div>
        {chartStyle === "area" ? (
          <ChartArea
            ariaLabel={copy.home.chart.aria(subtitle, sent)}
            className="min-h-36 flex-1 max-md:min-h-56"
            data={chartData}
            unitLabel={copy.home.chart.unit}
          />
        ) : (
          <ChartBar
            ariaLabel={copy.home.chart.aria(subtitle, sent)}
            className="min-h-36 flex-1 max-md:min-h-56"
            data={chartData}
            unitLabel={copy.home.chart.unit}
          />
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-border px-4 py-2 text-xs text-muted-foreground tabular-nums sm:px-5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span>{copy.home.chart.avgDaily(averageText)}</span>
          {peakPoint === null || peakPoint.value === 0 ? null : (
            <span>
              {copy.home.chart.peakLabel(peakPoint.value, peakPoint.label)}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span>{copy.home.chart.confirmedCount(confirmed)}</span>
        </div>
      </div>
    </Card>
  );
}
