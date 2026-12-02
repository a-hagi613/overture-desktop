/**
 * Proof S2 (`docs/SPEC.md` §21): the FreeHire ATS-only query, and "apply_url → employer ATS" identity derivable for
 * at least 95% of a 50-posting sample.
 *
 * This is a read-only proof runner, not product code: it asks the live public FreeHire API for the newest postings of
 * every supported family, follows each employer link with HEAD exactly as the engine does, and reports how many
 * resolve to `(ats, tenant, posting_id)`. It never logs in, never fills a form and never submits anything.
 *
 * The recorded report is anonymised on purpose: family names and counts only, never a company, a URL or a slug. Run it
 * with `bun run engine/src/sources/s2-proof.ts --write` to refresh `fixtures/freehire/s2-report.json`.
 */

import { writeFileSync } from "node:fs";

import { z } from "zod";

import { ATS_VALUES, atsForFreehireSource } from "@overture/shared/ats";
import type { Ats } from "@overture/shared/ats";
import { atsJobIdOf } from "@overture/shared/freehire";
import type { FreehireJobRecord } from "@overture/shared/freehire";
import { overtureUserAgent } from "@overture/shared/version";

import {
  createFreehireJobSource,
  FREEHIRE_DEFAULT_BASE_URL,
} from "./freehire-client.ts";
import type { JobIdentityOutcome } from "./identity.ts";
import { resolveJobIdentity } from "./identity.ts";
import type { FetchLike, JobSource } from "./source.ts";

/** The bar the spec sets: 95% of the sample must carry a derivable identity. */
export const S2_MIN_ACCURACY = 0.95;

/** The spec's sample size. Two per family over 30 families clears it. */
export const S2_SAMPLE_SIZE = 50;

export interface S2FamilySample {
  family: Ats;
  sampled: number;
  derived: number;
  /** Postings whose URL id equals the id FreeHire's own `external_id` carries. */
  concordant: number;
}

export interface S2Report {
  kind: "s2-identity";
  /** The UTC date the sample was taken. */
  at: string;
  sampleSize: number;
  derived: number;
  accuracy: number;
  concordant: number;
  /** The size of the ATS-only query the sample came from (FreeHire's `meta.total`). */
  atsOnlyTotal: number;
  families: readonly S2FamilySample[];
}

export const S2ReportSchema = z.object({
  accuracy: z.number().min(0).max(1),
  at: z.string().min(1),
  atsOnlyTotal: z.number().int().min(0),
  concordant: z.number().int().min(0),
  derived: z.number().int().min(0),
  families: z.array(
    z.object({
      concordant: z.number().int().min(0),
      derived: z.number().int().min(0),
      family: z.enum(ATS_VALUES),
      sampled: z.number().int().min(0),
    }),
  ),
  kind: z.literal("s2-identity"),
  sampleSize: z.number().int().min(0),
});

export interface S2Options {
  source: JobSource;
  baseUrl: string;
  fetchImpl?: FetchLike | undefined;
  /** How many postings to take per family; defaults to two, which clears 50 over 30 families. */
  perFamily?: number | undefined;
  sampleSize?: number | undefined;
  identity?:
    ((job: FreehireJobRecord) => Promise<JobIdentityOutcome>) | undefined;
  now?: (() => number) | undefined;
}

/**
 * Collects the newest postings of every supported family, one small search each, until the sample is full.
 * @param options The source and the sample bounds.
 * @returns The sampled records, in family order.
 */
export async function collectSample(options: {
  source: JobSource;
  perFamily?: number | undefined;
  sampleSize?: number | undefined;
}): Promise<FreehireJobRecord[]> {
  const perFamily = Math.max(1, options.perFamily ?? 2);
  const defaultSampleSize = ATS_VALUES.length * perFamily;
  const sampleSize = Math.max(1, options.sampleSize ?? defaultSampleSize);

  const collect = async (
    familyIndex: number,
    sample: readonly FreehireJobRecord[],
  ): Promise<readonly FreehireJobRecord[]> => {
    const family = ATS_VALUES[familyIndex];

    if (family === undefined || sample.length >= sampleSize) {
      return sample;
    }

    const page = await options.source.search({
      families: [family],
      limit: perFamily,
    });

    return await collect(familyIndex + 1, [
      ...sample,
      ...page.jobs.slice(0, sampleSize - sample.length),
    ]);
  };

  return [...(await collect(0, []))];
}

/**
 * Runs proof S2 against a source: sample, resolve, count.
 * @param options The source, the fetcher and the sample bounds.
 * @returns The anonymised report.
 */
export async function runS2Proof(options: S2Options): Promise<S2Report> {
  const perFamily = Math.max(1, options.perFamily ?? 2);

  const sampleSize = Math.max(
    1,
    options.sampleSize ?? ATS_VALUES.length * perFamily,
  );

  const identity =
    options.identity ??
    (async (job: FreehireJobRecord) =>
      await resolveJobIdentity(job, {
        baseUrl: options.baseUrl,
        fetchImpl: options.fetchImpl,
      }));

  const totalPage = await options.source.search({ limit: 1 });

  const sample = await collectSample({
    perFamily,
    sampleSize,
    source: options.source,
  });

  const byFamily = new Map<Ats, S2FamilySample>();
  let derived = 0;
  let concordant = 0;

  const resolveAll = async (index: number): Promise<void> => {
    const job = sample[index];

    if (job === undefined) {
      return;
    }

    const family = atsForFreehireSource(job.source);

    if (family !== null) {
      const current = byFamily.get(family) ?? {
        concordant: 0,
        derived: 0,
        family,
        sampled: 0,
      };

      const outcome = await identity(job);

      const matchesFreehireId =
        outcome.kind === "identified" &&
        outcome.identity.postingId === atsJobIdOf(job.external_id);

      current.sampled += 1;

      if (outcome.kind === "identified") {
        current.derived += 1;
        derived += 1;
      }

      if (matchesFreehireId) {
        current.concordant += 1;
        concordant += 1;
      }

      byFamily.set(family, current);
    }

    await resolveAll(index + 1);
  };

  await resolveAll(0);

  return {
    accuracy:
      sample.length === 0 ? 0 : Number((derived / sample.length).toFixed(4)),
    at: new Date(options.now?.() ?? Date.now()).toISOString().slice(0, 10),
    atsOnlyTotal: totalPage.total,
    concordant,
    derived,
    families: [...byFamily.values()],
    kind: "s2-identity",
    sampleSize: sample.length,
  };
}

/**
 * Whether a report clears the spec's bar.
 * @param report The report.
 * @returns True at or above {@link S2_MIN_ACCURACY}.
 */
export function s2ReportPasses(report: S2Report): boolean {
  return (
    report.sampleSize >= S2_SAMPLE_SIZE && report.accuracy >= S2_MIN_ACCURACY
  );
}

/**
 * Renders a report as the JSON fixture the tests read.
 * @param report The report.
 * @returns The compact JSON.
 */
export function serialiseS2Report(report: S2Report): string {
  return `${JSON.stringify(report, null, 2)}\n`;
}

if (import.meta.main) {
  const writeIndex = process.argv.indexOf("--write");

  const writePath =
    writeIndex === -1 ? null : (process.argv[writeIndex + 1] ?? null);

  const perFamilyIndex = process.argv.indexOf("--per-family");

  const perFamily =
    perFamilyIndex === -1 ? 2 : Number(process.argv[perFamilyIndex + 1] ?? "2");

  const source = createFreehireJobSource({ userAgent: overtureUserAgent() });

  const report = await runS2Proof({
    baseUrl: FREEHIRE_DEFAULT_BASE_URL,
    perFamily: Number.isFinite(perFamily) ? perFamily : 2,
    source,
  });

  process.stdout.write(
    `S2 identity proof: ${String(report.derived)}/${String(report.sampleSize)} derivable ` +
      `(${(report.accuracy * 100).toFixed(1)}%, bar ${(S2_MIN_ACCURACY * 100).toFixed(0)}%), ` +
      `${String(report.concordant)} matching FreeHire's own id, ` +
      `${String(report.atsOnlyTotal)} ATS-only postings counted\n`,
  );

  for (const family of report.families) {
    process.stdout.write(
      `  ${family.family.padEnd(16)} ${String(family.derived)}/${String(family.sampled)}` +
        `  ${String(family.concordant)} match FreeHire id\n`,
    );
  }

  if (writePath !== null) {
    writeFileSync(writePath, serialiseS2Report(report));

    process.stdout.write(`saved ${writePath}\n`);
  }

  if (!s2ReportPasses(report)) {
    process.stderr.write(
      "S2: the sample did not reach 95% identity on at least 50 postings\n",
    );
    process.exitCode = 1;
  }
}
