import { useId, useState } from "react";
import type { MouseEvent } from "react";

import { cn } from "./cn.ts";
import { ChartTooltip } from "./chart-tooltip.tsx";
import {
  CHART_DOT_LIMIT,
  CHART_EDGE,
  CHART_GRID_LINES,
  CHART_MARGIN,
  labelStepOf,
  monotonePath,
  nearestIndexOf,
  showLabelAt,
  useChartBox,
  yAxisMaxOf,
} from "./chart-svg.tsx";
import type { ChartDatum } from "./chart-svg.tsx";

const AXIS_TEXT = {
  fill: "var(--color-muted-foreground)",
  fontSize: 12,
} as const;

/**
 * The Applications sent line: a smoothed-free line with a soft area under it, a dashed average, a dot per day while
 * the range is short, and a tooltip under the pointer. The same picture as Overture's area chart, drawn in SVG.
 *
 * @param props The accessible name, size class, data and the unit the tooltip prints.
 * @param props.ariaLabel The chart's accessible name, which also says the total.
 * @param props.className Extra classes for the chart's box.
 * @param props.data One point per day, oldest first.
 * @param props.unitLabel The word after the value in the tooltip.
 * @returns The chart.
 */
export function ChartArea({
  ariaLabel,
  className,
  data,
  unitLabel,
}: {
  ariaLabel: string;
  className?: string;
  data: readonly ChartDatum[];
  unitLabel: string;
}) {
  const gradientId = `ov-area-${useId().replaceAll(":", "")}`;
  const [ref, box] = useChartBox<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);

  const { bottom, left, right, top } = CHART_MARGIN;
  const count = data.length;
  const innerWidth = Math.max(0, box.width - left - right);
  const innerHeight = Math.max(0, box.height - top - bottom);
  const baseline = top + innerHeight;
  const plotLeft = left + CHART_EDGE;
  const plotWidth = Math.max(0, innerWidth - 2 * CHART_EDGE);
  const yMax = yAxisMaxOf(data.map((point) => point.value));
  const total = data.reduce((sum, point) => sum + point.value, 0);
  const average = count > 0 ? total / count : 0;

  const xOf = (index: number) =>
    plotLeft + (count <= 1 ? plotWidth / 2 : (index * plotWidth) / (count - 1));

  const yOf = (value: number) =>
    top + innerHeight - (value / yMax) * innerHeight;

  const linePath = monotonePath(
    data.map((point, index) => ({ x: xOf(index), y: yOf(point.value) })),
  );

  const areaPath =
    count === 0
      ? ""
      : `${linePath} L${xOf(count - 1).toFixed(1)},${baseline.toFixed(1)} L${xOf(0).toFixed(1)},${baseline.toFixed(1)} Z`;

  const step = labelStepOf(count, plotWidth);
  const active = hover === null ? null : (data[hover] ?? null);

  const onMove = (event: MouseEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();

    setHover(
      nearestIndexOf(event.clientX - rect.left, left, innerWidth, count),
    );
  };

  return (
    <figure
      aria-label={ariaLabel}
      className={cn("relative m-0 min-h-40 w-full flex-1", className)}
    >
      <div className="absolute inset-0" ref={ref}>
        {box.width > 0 && box.height > 0 ? (
          <svg
            aria-hidden="true"
            height={box.height}
            onMouseLeave={() => {
              setHover(null);
            }}
            onMouseMove={onMove}
            width={box.width}
          >
            <defs>
              <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
                <stop
                  offset="5%"
                  stopColor="var(--color-signal)"
                  stopOpacity={0.28}
                />
                <stop
                  offset="95%"
                  stopColor="var(--color-signal)"
                  stopOpacity={0.02}
                />
              </linearGradient>
            </defs>

            {Array.from({ length: CHART_GRID_LINES + 1 }, (_, line) => {
              const value = Math.round((yMax * line) / CHART_GRID_LINES);
              const y = yOf(value);

              return (
                <g key={line}>
                  <line
                    stroke="var(--color-border)"
                    strokeDasharray="3 3"
                    strokeOpacity={0.6}
                    x1={left}
                    x2={box.width - right}
                    y1={y}
                    y2={y}
                  />
                  <text
                    dominantBaseline="middle"
                    style={AXIS_TEXT}
                    textAnchor="end"
                    x={left - 8}
                    y={y}
                  >
                    {String(value)}
                  </text>
                </g>
              );
            })}

            {data.map((point, index) =>
              showLabelAt(index, count, step) ? (
                <text
                  dominantBaseline="hanging"
                  key={`${point.label}-${String(index)}`}
                  style={AXIS_TEXT}
                  textAnchor="middle"
                  x={xOf(index)}
                  y={baseline + 8}
                >
                  {point.label}
                </text>
              ) : null,
            )}

            {average > 0 ? (
              <line
                stroke="var(--color-muted-foreground)"
                strokeDasharray="4 4"
                strokeOpacity={0.45}
                x1={left}
                x2={box.width - right}
                y1={yOf(average)}
                y2={yOf(average)}
              />
            ) : null}

            {count === 0 ? null : (
              <path d={areaPath} fill={`url(#${gradientId})`} />
            )}
            {count === 0 ? null : (
              <path
                d={linePath}
                fill="none"
                stroke="var(--color-signal)"
                strokeWidth={2.25}
              />
            )}

            {count <= CHART_DOT_LIMIT
              ? data.map((point, index) => (
                  <circle
                    cx={xOf(index)}
                    cy={yOf(point.value)}
                    fill="var(--color-card)"
                    key={`dot-${String(index)}`}
                    r={hover === index ? 5 : 3.5}
                    stroke="var(--color-signal)"
                    strokeWidth={hover === index ? 2.5 : 2}
                  />
                ))
              : null}

            {hover === null ? null : (
              <line
                stroke="var(--color-input)"
                strokeDasharray="4 4"
                strokeWidth={1}
                x1={xOf(hover)}
                x2={xOf(hover)}
                y1={top}
                y2={baseline}
              />
            )}
          </svg>
        ) : null}

        {active === null || hover === null ? null : (
          <div
            className="pointer-events-none absolute -translate-x-1/2 -translate-y-full"
            style={{
              left: xOf(hover),
              top: Math.max(0, yOf(active.value) - 8),
            }}
          >
            <ChartTooltip
              active
              label={active.label}
              payload={[{ value: active.value }]}
              unitLabel={unitLabel}
            />
          </div>
        )}
      </div>
    </figure>
  );
}
