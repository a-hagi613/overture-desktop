import { describe, expect, test } from "bun:test";

import {
  labelStepOf,
  monotonePath,
  nearestIndexOf,
  showLabelAt,
  yAxisMaxOf,
} from "./chart-svg.tsx";

describe("yAxisMaxOf", () => {
  test("adds a quarter above the largest value and never goes below 2", () => {
    expect(yAxisMaxOf([0, 0])).toBe(2);
    expect(yAxisMaxOf([4, 8])).toBe(10);
  });
});

describe("labelStepOf and showLabelAt", () => {
  test("a short plot draws every label", () => {
    expect(labelStepOf(7, 560)).toBe(1);
    expect(showLabelAt(3, 7, 1)).toBe(true);
  });

  test("a long plot thins labels and always keeps the first and last", () => {
    const step = labelStepOf(30, 300);
    expect(step).toBeGreaterThan(1);
    expect(showLabelAt(0, 30, step)).toBe(true);
    expect(showLabelAt(29, 30, step)).toBe(true);
    expect(showLabelAt(1, 30, step)).toBe(false);
  });

  test("a label next to the last one is dropped so the two do not collide", () => {
    expect(showLabelAt(26, 30, 3)).toBe(false);
  });
});

describe("nearestIndexOf", () => {
  test("maps a pointer position to the nearest point and clamps at the edges", () => {
    expect(nearestIndexOf(100, 100, 300, 7)).toBe(0);
    expect(nearestIndexOf(250, 100, 300, 7)).toBe(3);
    expect(nearestIndexOf(999, 100, 300, 7)).toBe(6);
    expect(nearestIndexOf(0, 100, 300, 7)).toBe(0);
  });

  test("an empty chart has no point, and a single point is always index 0", () => {
    expect(nearestIndexOf(50, 100, 300, 0)).toBeNull();
    expect(nearestIndexOf(50, 100, 300, 1)).toBe(0);
  });
});

describe("monotonePath", () => {
  test("no points gives an empty path, one point gives a move", () => {
    expect(monotonePath([])).toBe("");
    expect(monotonePath([{ x: 1, y: 2 }])).toBe("M1.0,2.0");
  });

  test("each segment is a cubic curve ending on the next point", () => {
    const path = monotonePath([
      { x: 0, y: 0 },
      { x: 10, y: 5 },
      { x: 20, y: 5 },
    ]);
    expect(path.startsWith("M0.0,0.0")).toBe(true);
    expect(path.match(/C/gu)?.length).toBe(2);
    expect(path.endsWith("20.0,5.0")).toBe(true);
  });

  test("a local peak stays flat instead of overshooting its neighbours", () => {
    const path = monotonePath([
      { x: 0, y: 0 },
      { x: 10, y: 10 },
      { x: 20, y: 0 },
    ]);
    // The control point at the peak carries zero slope, so it cannot bulge above y=10.
    const controls = [...path.matchAll(/(-?\d+\.\d),(-?\d+\.\d)/gu)].map(
      (match) => Number(match[2]),
    );
    expect(Math.max(...controls)).toBeLessThanOrEqual(10);
  });
});
