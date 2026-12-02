import { describe, expect, test } from "bun:test";

import { ATS_VALUES, BUNDLE_B_ATS } from "@overture/shared/ats";
import { adapterFor, ATS_ADAPTERS } from "@overture/engine/ats";
import { bamboohrAdapter } from "@overture/engine/ats/bamboohr/adapter";
import { breezyAdapter } from "@overture/engine/ats/breezy/adapter";
import { gemAdapter } from "@overture/engine/ats/gem/adapter";
import { GEM_HTTP_READ } from "@overture/engine/ats/gem/reader";
import { jazzhrAdapter } from "@overture/engine/ats/jazzhr/adapter";
import { jobviteAdapter } from "@overture/engine/ats/jobvite/adapter";
import { pinpointAdapter } from "@overture/engine/ats/pinpoint/adapter";
import { ripplingAdapter } from "@overture/engine/ats/rippling/adapter";
import { RIPPLING_HTTP_READ } from "@overture/engine/ats/rippling/reader";

/**
 * §21 adapter registry for bundle B (P11): every family the bundle names has exactly one adapter registered through
 * the one contract, and each board's form selector is its own.
 */
describe("§21 bundle B adapter registry", () => {
  test("registers every bundle B family through the adapter contract", () => {
    for (const ats of BUNDLE_B_ATS) {
      const adapter = adapterFor(ats);

      expect(adapter).not.toBeNull();
      expect(adapter?.ats).toBe(ats);
      expect(adapter?.formSelector).not.toBe("");
    }
  });

  test("maps each family to its own adapter", () => {
    expect(adapterFor("bamboohr")).toBe(bamboohrAdapter);
    expect(adapterFor("breezy")).toBe(breezyAdapter);
    expect(adapterFor("jazzhr")).toBe(jazzhrAdapter);
    expect(adapterFor("jobvite")).toBe(jobviteAdapter);
    expect(adapterFor("pinpoint")).toBe(pinpointAdapter);
    expect(adapterFor("rippling")).toBe(ripplingAdapter);
    expect(adapterFor("gem")).toBe(gemAdapter);
    expect(ATS_ADAPTERS.size).toBe(ATS_VALUES.length);
  });

  test("gives every bundle B family a distinct form selector", () => {
    const selectors = BUNDLE_B_ATS.map(
      (ats) => adapterFor(ats)?.formSelector ?? "",
    );

    expect(new Set(selectors).size).toBe(selectors.length);
    expect(ATS_ADAPTERS.get("bamboohr")).toBe(bamboohrAdapter);
  });
});

describe("§8 step 2 browser reads", () => {
  test("reports the two JavaScript-rendered boards as browser reads over HTTP", () => {
    expect(RIPPLING_HTTP_READ).toMatchObject({ kind: "unavailable" });
    expect(GEM_HTTP_READ).toMatchObject({ kind: "unavailable" });
  });
});
