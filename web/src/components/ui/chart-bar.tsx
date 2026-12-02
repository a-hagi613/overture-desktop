import { useState } from "react";
import type { MouseEvent } from "react";

import { cn } from "./cn.ts";
import { ChartTooltip } from "./chart-tooltip.tsx";
import {
  CHART_EDGE,
  CHART_GRID_LINES,
  CHART_MARGIN,
  labelStepOf,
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

/** The share of each day's slot the bar fills; the rest is the gap between bars. */
const BAR_SHARE = 0.6;

/**
 * The Applications sent bars: one bar per day, the hovered day in full colour, and the same axes and tooltip as the
 * line. The SVG version of Overture's bar chart.
 *
 * @param props The accessible name, size class, data and the unit the tooltip prints.
 * @param props.ariaLabel The chart's accessible name, which also says the total.
 * @param props.className Extra classes for the chart's box.
 * @param props.data One bar per day, oldest first.
 * @param props.unitLabel The word after the value in the tooltip.
 * @returns The chart.
 */
export function ChartBar({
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
  const [ref, box] = useChartBox<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);

  const { bottom, left, right, top } = CHART_MARGIN;
  const count = data.length;
  const innerWidth = Math.max(0, box.width - left - right);
  const innerHeight = Math.max(0, box.height - top - bottom);
  const baseline = top + innerHeight;
  const yMax = yAxisMaxOf(data.map((point) => point.value));
  const plotLeft = left + CHART_EDGE;
  const plotWidth = Math.max(0, innerWidth - 2 * CHART_EDGE);
  const slot = count === 0 ? 0 : plotWidth / count;
  const barWidth = Math.max(2, slot * BAR_SHARE);

  const yOf = (value: number) =>
    top + innerHeight - (value / yMax) * innerHeight;

  const centreOf = (index: number) => plotLeft + slot * index + slot / 2;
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
                  x={centreOf(index)}
                  y={baseline + 8}
                >
                  {point.label}
                </text>
              ) : null,
            )}

            {data.map((point, index) => (
              <rect
                fill="var(--color-signal)"
                height={Math.max(0, baseline - yOf(point.value))}
                key={`bar-${String(index)}`}
                opacity={hover === null || hover === index ? 1 : 0.55}
                rx={2}
                width={barWidth}
                x={centreOf(index) - barWidth / 2}
                y={yOf(point.value)}
              />
            ))}
          </svg>
        ) : null}

        {active === null || hover === null ? null : (
          <div
            className="pointer-events-none absolute -translate-x-1/2 -translate-y-full"
            style={{
              left: centreOf(hover),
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
