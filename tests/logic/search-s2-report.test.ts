import { describe, expect, test } from "bun:test";

import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  ATS_VALUES,
  atsForFreehireSource,
  FREEHIRE_SOURCE_TO_ATS,
} from "@overture/shared/ats";
import { normaliseFreehireJob } from "@overture/shared/freehire";

import type { JobIdentityOutcome } from "@overture/engine/sources/identity";
import type { JobSource } from "@overture/engine/sources/source";
import {
  collectSample,
  runS2Proof,
  S2_MIN_ACCURACY,
  S2_SAMPLE_SIZE,
  S2ReportSchema,
  s2ReportPasses,
  serialiseS2Report,
} from "@overture/engine/sources/s2-proof";

const root = join(import.meta.dir, "..", "..");

function identityFor(job: {
  source: string;
  public_slug: string;
}): JobIdentityOutcome {
  const family = atsForFreehireSource(job.source);

  if (family === null) {
    return { family: job.source, kind: "unsupported_ats" };
  }

  return {
    applyUrl: "https://example.invalid/job",
    companyDomain: "example.invalid",
    familyMismatch: false,
    hops: [],
    identity: { ats: family, postingId: job.public_slug, tenant: "tenant" },
    kind: "identified",
    recordFamily: family,
  };
}

const SLUG_BY_FAMILY = new Map(
  Object.entries(FREEHIRE_SOURCE_TO_ATS).map(([slug, family]) => [
    family,
    slug,
  ]),
);

function fakeSource(perFamily = 2): JobSource {
  return {
    search: async (query) => {
      await Promise.resolve();

      const family = query.families?.[0];

      if (family === undefined) {
        return {
          exhausted: false,
          ignored: { params: [], values: [] },
          jobs: [],
          total: 1_234_567,
        };
      }

      const slug = SLUG_BY_FAMILY.get(family) ?? family;

      const jobs = Array.from(
        { length: Math.min(perFamily, query.limit ?? 100) },
        (_, index) =>
          normaliseFreehireJob({
            company: "Example",
            external_id: `${slug}:${String(index)}`,
            public_slug: `${slug}-${String(index)}`,
            source: slug,
            title: "A role",
          }),
      );

      return {
        exhausted: false,
        ignored: { params: [], values: [] },
        jobs,
        total: jobs.length,
      };
    },
  } satisfies JobSource;
}

describe("proof S2 (§21)", () => {
  test("samples every family and measures derivability", async () => {
    const report = await runS2Proof({
      baseUrl: "https://freehire.me",
      identity: async (job) => {
        await Promise.resolve();

        return identityFor(job);
      },
      now: () => Date.parse("2026-12-01T10:00:00Z"),
      perFamily: 2,
      sampleSize: 60,
      source: fakeSource(2),
    });

    expect(report.sampleSize).toBe(60);
    expect(report.derived).toBe(60);
    expect(report.concordant).toBe(0);
    expect(report.accuracy).toBe(1);
    expect(report.families).toHaveLength(ATS_VALUES.length);
    expect(report.atsOnlyTotal).toBe(1_234_567);
    expect(report.at).toBe("2026-12-01");
    expect(s2ReportPasses(report)).toBe(true);
  });

  test("counts an unreadable link against the bar", async () => {
    const report = await runS2Proof({
      baseUrl: "https://freehire.me",
      identity: async (job) => {
        await Promise.resolve();

        return job.public_slug.startsWith("greenhouse-")
          ? { kind: "identity_failed", reason: "unparseable_url" }
          : identityFor(job);
      },
      perFamily: 1,
      sampleSize: 30,
      source: fakeSource(1),
    });

    expect(report.sampleSize).toBe(30);
    expect(report.derived).toBe(29);
    expect(report.accuracy).toBe(0.9667);
  });

  test("stops collecting at the sample size", async () => {
    const sample = await collectSample({
      perFamily: 2,
      sampleSize: 5,
      source: fakeSource(2),
    });

    expect(sample).toHaveLength(5);
  });

  test("fails the bar below 95% or below 50 postings", () => {
    const base = {
      accuracy: 1,
      at: "2026-12-01",
      atsOnlyTotal: 10,
      concordant: 0,
      derived: 50,
      families: [],
      kind: "s2-identity",
      sampleSize: 50,
    } as const;

    expect(s2ReportPasses(base)).toBe(true);
    expect(s2ReportPasses({ ...base, accuracy: 0.94 })).toBe(false);
    expect(s2ReportPasses({ ...base, derived: 49, sampleSize: 49 })).toBe(
      false,
    );
    expect(S2_MIN_ACCURACY).toBe(0.95);
    expect(S2_SAMPLE_SIZE).toBe(50);
  });

  test("the recorded report clears the bar and carries no employer detail", () => {
    const raw = readFileSync(
      join(root, "fixtures", "freehire", "s2-report.json"),
      "utf8",
    );

    const report = S2ReportSchema.parse(JSON.parse(raw));

    const sampled = report.families.reduce(
      (total, family) => total + family.sampled,
      0,
    );

    const derived = report.families.reduce(
      (total, family) => total + family.derived,
      0,
    );

    expect(s2ReportPasses(report)).toBe(true);
    expect(report.sampleSize).toBeGreaterThanOrEqual(S2_SAMPLE_SIZE);
    expect(report.accuracy).toBeGreaterThanOrEqual(S2_MIN_ACCURACY);
    expect(sampled).toBe(report.sampleSize);
    expect(derived).toBe(report.derived);
    expect(report.accuracy).toBe(
      Number((report.derived / report.sampleSize).toFixed(4)),
    );
    expect(report.families.length).toBeGreaterThanOrEqual(25);

    for (const forbidden of ["http", "www.", ".com", "company", "slug"]) {
      expect(serialiseS2Report(report).toLowerCase()).not.toContain(forbidden);
    }
  });
});
