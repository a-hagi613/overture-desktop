import { describe, expect, test } from "bun:test";

import { NEEDS_YOU_REASONS } from "@overture/shared";

import {
  needsYouResolutionsFor,
  reasonLabel,
} from "../../web/src/lib/needs-you.ts";

describe("§6 needs_you reasons", () => {
  test("every reason has a plain-English label", () => {
    for (const reason of NEEDS_YOU_REASONS) {
      expect(reasonLabel(reason).length).toBeGreaterThan(0);
    }
  });

  test("a new_question offers resume with an answer, reject, and close", () => {
    expect(needsYouResolutionsFor("new_question")).toEqual([
      { resolution: "resumed", needsValue: true },
      { resolution: "rejected", needsValue: false },
      { resolution: "closed", needsValue: false },
    ]);
  });

  test("a captcha is resolved by solving it in Live view, so it needs no typed value", () => {
    const options = needsYouResolutionsFor("captcha");

    expect(options.find((o) => o.resolution === "resumed")?.needsValue).toBe(
      false,
    );
  });

  test("every reason offers at least resume and reject", () => {
    for (const reason of NEEDS_YOU_REASONS) {
      const resolutions = needsYouResolutionsFor(reason).map(
        (o) => o.resolution,
      );

      expect(resolutions).toContain("resumed");
      expect(resolutions).toContain("rejected");
    }
  });
});
