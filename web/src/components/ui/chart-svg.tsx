import { useLayoutEffect, useRef, useState } from "react";
import type { RefObject } from "react";

/** One point of a chart: the label under it and the value it draws. */
export interface ChartDatum {
  label: string;
  value: number;
}

/** The size of a chart's box in CSS pixels, measured after layout. */
export interface ChartBox {
  height: number;
  width: number;
}

/** The space around the plot: room for the value axis on the left and the day labels underneath. */
export const CHART_MARGIN = {
  bottom: 28,
  left: 40,
  right: 12,
  top: 12,
} as const;

/** Gridlines drawn across the plot. */
export const CHART_GRID_LINES = 4;

/** Space kept clear at each end of the plot, so the first and last day labels are not cut off. */
export const CHART_EDGE = 16;

/** Dots are drawn only while the series is short enough to read them. */
export const CHART_DOT_LIMIT = 31;

/**
 * Measures an element and keeps the measurement current as its size changes. The SVG draws in pixels, so it needs the
 * real width and height rather than a viewBox that would stretch the text.
 * @returns A ref for the element and its last measured box.
 */
export function useChartBox<Element extends HTMLElement>(): [
  RefObject<Element | null>,
  ChartBox,
] {
  const ref = useRef<Element | null>(null);
  const [box, setBox] = useState<ChartBox>({ height: 0, width: 0 });

  useLayoutEffect(() => {
    const element = ref.current;

    const update = () => {
      if (element !== null) {
        setBox({ height: element.clientHeight, width: element.clientWidth });
      }
    };

    update();

    const observer = new ResizeObserver(update);

    if (element !== null) {
      observer.observe(element);
    }

    return () => {
      observer.disconnect();
    };
  }, []);

  return [ref, box];
}

/**
 * The top of the value axis: 25% above the largest value, and never below 2, as Overture's chart draws it.
 * @param values Every value on the chart.
 * @returns The axis maximum, a whole number.
 */
export function yAxisMaxOf(values: readonly number[]): number {
  let largest = 0;

  for (const value of values) {
    largest = Math.max(largest, value);
  }

  return Math.max(2, Math.ceil(largest * 1.25));
}

/**
 * Which day labels to draw, so they do not collide: about one label per 56 pixels, with the first and last always
 * drawn.
 * @param count How many points the chart has.
 * @param innerWidth The plot's width in pixels.
 * @returns Draw every `step`-th label.
 */
export function labelStepOf(count: number, innerWidth: number): number {
  const fit = Math.max(1, Math.floor(innerWidth / 56));

  return Math.max(1, Math.ceil(count / fit));
}

/**
 * Whether the label at an index is drawn: every `step`-th one, plus the last, but never one that sits too close to
 * the last label.
 * @param index The point's index.
 * @param count How many points the chart has.
 * @param step The label step from `labelStepOf`.
 * @returns Whether to draw the label.
 */
export function showLabelAt(
  index: number,
  count: number,
  step: number,
): boolean {
  const last = count - 1;

  if (index === last) {
    return true;
  }

  return index % step === 0 && last - index >= step;
}

/**
 * The index of the point nearest to a horizontal position inside the plot.
 * @param offsetX The pointer's x position relative to the chart's left edge.
 * @param plotLeft Where the plot starts.
 * @param plotWidth The plot's width.
 * @param count How many points the chart has.
 * @returns The nearest index, or null for an empty chart.
 */
export function nearestIndexOf(
  offsetX: number,
  plotLeft: number,
  plotWidth: number,
  count: number,
): number | null {
  if (count === 0) {
    return null;
  }

  if (count === 1 || plotWidth <= 0) {
    return 0;
  }

  const ratio = (offsetX - plotLeft) / plotWidth;
  const index = Math.round(ratio * (count - 1));

  return Math.min(count - 1, Math.max(0, index));
}

/** A point of a chart in pixels. */
export interface ChartPoint {
  x: number;
  y: number;
}

/**
 * The line through the points as a smooth curve that never overshoots between two points (Fritsch–Carlson, the same
 * monotone curve Recharts draws for Overture's line). A flat run stays flat instead of bulging.
 * @param points The points, left to right.
 * @returns The SVG path data.
 */
export function monotonePath(points: readonly ChartPoint[]): string {
  const count = points.length;
  const [first] = points;

  if (first === undefined) {
    return "";
  }

  if (count === 1) {
    return `M${first.x.toFixed(1)},${first.y.toFixed(1)}`;
  }

  const slopes: number[] = [];
  const widths: number[] = [];

  for (let index = 0; index < count - 1; index += 1) {
    const from = points[index] ?? first;
    const to = points[index + 1] ?? from;
    const width = to.x - from.x;

    widths.push(width);
    slopes.push(width === 0 ? 0 : (to.y - from.y) / width);
  }

  const tangents: number[] = [slopes[0] ?? 0];

  for (let index = 1; index < count - 1; index += 1) {
    const before = slopes[index - 1] ?? 0;
    const after = slopes[index] ?? 0;

    tangents.push(before * after <= 0 ? 0 : (before + after) / 2);
  }

  tangents.push(slopes[count - 2] ?? 0);

  for (let index = 0; index < count - 1; index += 1) {
    const slope = slopes[index] ?? 0;

    if (slope === 0) {
      tangents[index] = 0;
      tangents[index + 1] = 0;
      continue;
    }

    const alpha = (tangents[index] ?? 0) / slope;
    const beta = (tangents[index + 1] ?? 0) / slope;
    const magnitude = alpha * alpha + beta * beta;

    if (magnitude > 9) {
      const scale = 3 / Math.sqrt(magnitude);

      tangents[index] = scale * alpha * slope;
      tangents[index + 1] = scale * beta * slope;
    }
  }

  let path = `M${first.x.toFixed(1)},${first.y.toFixed(1)}`;

  for (let index = 0; index < count - 1; index += 1) {
    const from = points[index] ?? first;
    const to = points[index + 1] ?? from;
    const third = widths[index] ?? 0;
    const controlOne = `${(from.x + third / 3).toFixed(1)},${(from.y + ((tangents[index] ?? 0) * third) / 3).toFixed(1)}`;
    const controlTwo = `${(to.x - third / 3).toFixed(1)},${(to.y - ((tangents[index + 1] ?? 0) * third) / 3).toFixed(1)}`;

    path += ` C${controlOne} ${controlTwo} ${to.x.toFixed(1)},${to.y.toFixed(1)}`;
  }

  return path;
}
