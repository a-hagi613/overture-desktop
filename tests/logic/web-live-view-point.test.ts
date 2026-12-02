import { describe, expect, test } from "bun:test";

import { liveViewPoint } from "../../web/src/lib/live-view-point.ts";

/**
 * §10.6: the Live view image is letterboxed (`object-contain`), so a click has to be mapped through the rendered
 * content rectangle and the frame's own pixel size (`docs/SPEC.md` §10.6).
 */
describe("§10.6 Live view click mapping", () => {
  test("maps the centre of a letterboxed frame to the centre of the page", () => {
    // A 1280x722 page inside a 900x420 box: the frame is width-limited, with bars on both sides.
    const point = liveViewPoint({
      boxHeight: 420,
      boxWidth: 900,
      clickX: 450,
      clickY: 210,
      left: 0,
      pageHeight: 722,
      pageWidth: 1280,
      top: 0,
    });

    expect(point?.x).toBeCloseTo(640, 1);
    expect(point?.y).toBeCloseTo(361, 1);
  });

  test("maps an exact-scale frame one-to-one", () => {
    const point = liveViewPoint({
      boxHeight: 360,
      boxWidth: 640,
      clickX: 360,
      clickY: 280,
      left: 40,
      pageHeight: 720,
      pageWidth: 1280,
      top: 100,
    });

    expect(point).toEqual({ x: 640, y: 360 });
  });

  test("ignores a click on a letterbox bar", () => {
    const point = liveViewPoint({
      boxHeight: 420,
      boxWidth: 900,
      clickX: 10,
      clickY: 210,
      left: 0,
      pageHeight: 722,
      pageWidth: 1280,
      top: 0,
    });

    expect(point).toBeNull();
  });
});
