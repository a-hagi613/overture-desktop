/**
 * The prep reader's browser seam (`docs/SPEC.md` §7.3, §8 step 2; issue #156).
 *
 * These are the cheap registry checks: without a browser read the session-gated families are not offered to prep,
 * and with one, the read the browser reports (including a tenant's session wall) reaches prep unchanged. The real
 * DOM read is exercised by `apply-browser-prep.test.ts` on the Camoufox driver.
 */

import { describe, expect, test } from "bun:test";

import type { Ats } from "@overture/shared/ats";

import { createEngineFormReaders } from "@overture/engine/ats/readers";
import type { FormRead } from "@overture/engine/prep/form";

import { WORKDAY_FORM_NEEDS_SIGN_IN } from "../../engine/src/ats/workday/reader.ts";
import { SUCCESSFACTORS_FORM_NEEDS_SIGN_IN } from "../../engine/src/ats/successfactors/reader.ts";

describe("the prep reader's browser seam", () => {
  test("offers no session-gated family without a browser read", async () => {
    const reader = createEngineFormReaders();

    expect(reader.supports?.("workday")).toBe(false);
    expect(reader.supports?.("successfactors")).toBe(false);

    const families = ["workday", "successfactors"] as const;

    const reads = await Promise.all(
      families.map(
        async (ats) =>
          await reader.read({
            ats,
            postingId: "JR-1",
            tenant: "sampleco",
            url: `https://${ats}.example.test/jobs/1`,
          }),
      ),
    );

    expect(reads).toEqual([
      { detail: WORKDAY_FORM_NEEDS_SIGN_IN, kind: "unavailable" },
      { detail: SUCCESSFACTORS_FORM_NEEDS_SIGN_IN, kind: "unavailable" },
    ]);
  });

  test("passes the browser's own verdict through for all four families", async () => {
    const requested: { ats: Ats; url: string }[] = [];

    const reader = createEngineFormReaders({
      browser: {
        read: async ({ ats, url }) => {
          requested.push({ ats, url });

          return await Promise.resolve<FormRead>({
            detail: `the ${ats} tenant asks for a session`,
            kind: "sign_in_required",
          });
        },
      },
    });

    for (const ats of [
      "rippling",
      "gem",
      "workday",
      "successfactors",
    ] as const) {
      expect(reader.supports?.(ats)).toBe(true);
    }

    const read = await reader.read({
      ats: "workday",
      postingId: "JR-1",
      tenant: "sampleco",
      url: "https://sampleco.wd1.myworkdayjobs.com/job/JR-1",
    });

    expect(read.kind).toBe("sign_in_required");
    expect(requested).toEqual([
      {
        ats: "workday",
        url: "https://sampleco.wd1.myworkdayjobs.com/job/JR-1",
      },
    ]);
  });
});
