import { describe, expect, test } from "bun:test";

import {
  actionForKey,
  actionForSwipe,
  SWIPE_THRESHOLD_PX,
} from "../../web/src/lib/review-keys.ts";

describe("§9 review keys", () => {
  test("A approves, E edits, R rejects, Right arrow means later", () => {
    expect(actionForKey("a", { typing: false })).toBe("approve");
    expect(actionForKey("e", { typing: false })).toBe("edit");
    expect(actionForKey("r", { typing: false })).toBe("reject");
    expect(actionForKey("ArrowRight", { typing: false })).toBe("later");
  });

  test("upper-case letters map to the same actions", () => {
    expect(actionForKey("A", { typing: false })).toBe("approve");
  });

  test("keys are ignored while the user is typing in a field", () => {
    expect(actionForKey("a", { typing: true })).toBeNull();
    expect(actionForKey("ArrowRight", { typing: true })).toBeNull();
  });

  test("unrelated keys do nothing", () => {
    expect(actionForKey("x", { typing: false })).toBeNull();
  });
});

describe("§9 touch swipe", () => {
  test("a swipe left past the threshold rejects, and a swipe right moves to later", () => {
    expect(actionForSwipe(-SWIPE_THRESHOLD_PX - 1)).toBe("reject");
    expect(actionForSwipe(SWIPE_THRESHOLD_PX + 1)).toBe("later");
  });

  test("a short drag does nothing, and a swipe never approves", () => {
    expect(actionForSwipe(10)).toBeNull();
    expect(actionForSwipe(-10)).toBeNull();
    expect(actionForSwipe(SWIPE_THRESHOLD_PX * 10)).not.toBe("approve");
  });
});
