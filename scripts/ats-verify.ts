/**
 * `bun run ats:verify` — the fill-only rehearsal for every ATS family (`docs/SPEC.md` §10.2–§10.5, §21 M3).
 *
 * One command reads a live posting's form, puts a fake profile's approved answers into Camoufox and stops at the
 * pre-submit diff. It never clicks a submit control and blocks a submitting navigation to the board, so no
 * application can leave the machine that runs it. The owner runs the same command with their own profile on their
 * laptop for a real fill-only proof; the devbox runs it with fixtures.
 *
 * The report and screenshots name the company and posting, so they stay in the output folder and never enter git.
 */

import { mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";

import {
  CamoufoxDriver,
  camoufoxBuildInstalled,
} from "@overture/engine/browser";
import {
  CAMOUFOX_BROWSER_BUILD,
  CAMOUFOX_BROWSER_SPECIFIER,
} from "@overture/engine/browser/camoufox-options";
import {
  createBrowserFormReader,
  createEngineFormReaders,
} from "@overture/engine/ats/readers";
import { adapterFor } from "@overture/engine/ats";
import { ATS_VALUES } from "@overture/shared/ats";
import type { Ats } from "@overture/shared/ats";
import {
  atsPostingFromUrl,
  runAtsFillOnly,
} from "@overture/engine/proofs/ats-fill-only";
import { parseS1Profile } from "@overture/engine/proofs/s1-fill-only";

const USAGE = `Usage: bun run ats:verify --job <posting-url> [--job <url> ...] [options]

Options:
  --job <url>       A live posting URL; the host decides the family (repeat 1–5 times)
  --family <id>     The family when the board is on the employer's own domain
  --profile <path>  Profile file (default: ~/.overture/s1-profile.json)
  --resume <path>   Resume PDF (default: the profile's "resume")
  --country <iso>   Country for country-scoped facts, e.g. US (default: none)
  --out <dir>       Folder for the report and screenshots (default: ~/overture-ats-<date>)
  --virtual         Run the browser window on an Xvfb display (devbox only)
  --help            Show this text

Nothing is ever submitted: no submit control is clicked, and a submitting navigation to the board is blocked.`;

interface Arguments {
  profilePath: string;
  outDir: string;
  jobs: string[];
  family: Ats | null;
  country: string | null;
  resumePath: string | null;
  virtual: boolean;
}

function expandHome(path: string) {
  return path.startsWith("~/") ? join(homedir(), path.slice(2)) : path;
}

/**
 * Whether a value names a family the engine ships.
 *
 * @param value The option value.
 * @returns True when it is a shipped family id.
 */
function isAts(value: string | undefined): value is Ats {
  return ATS_VALUES.some((candidate) => candidate === value);
}

function parseArguments(argv: readonly string[]): Arguments {
  let profilePath = join(homedir(), ".overture", "s1-profile.json");

  let outDir = join(
    homedir(),
    `overture-ats-${new Date().toISOString().replaceAll(/[:.]/gu, "-").slice(0, 19)}`,
  );

  const jobs: string[] = [];

  let family: Ats | null = null;
  let country: string | null = null;
  let resumePath: string | null = null;
  let virtual = false;

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    const value = argv[index + 1];

    switch (argument) {
      case "--profile": {
        profilePath = expandHome(value ?? "");
        index += 1;
        break;
      }

      case "--job": {
        if (value !== undefined) {
          jobs.push(value);
        }

        index += 1;
        break;
      }

      case "--family": {
        if (!isAts(value)) {
          throw new Error(`unknown family ${value ?? ""}; run with --help`);
        }

        family = value;
        index += 1;
        break;
      }

      case "--country": {
        country = value?.toUpperCase() ?? null;
        index += 1;
        break;
      }

      case "--resume": {
        resumePath = value === undefined ? null : expandHome(value);
        index += 1;
        break;
      }

      case "--out": {
        outDir = expandHome(value ?? "");
        index += 1;
        break;
      }

      case "--virtual": {
        virtual = true;
        break;
      }

      default: {
        throw new Error(`unknown option ${argument ?? ""}; run with --help`);
      }
    }
  }

  return { country, family, jobs, outDir, profilePath, resumePath, virtual };
}

const write = (text: string) => process.stdout.write(`${text}\n`);

function fail(message: string): never {
  process.stderr.write(`ats-verify: ${message}\n`);
  process.exit(2);
}

if (process.argv.includes("--help")) {
  write(USAGE);
  process.exit(0);
}

const args = (() => {
  try {
    return parseArguments(process.argv.slice(2));
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error));
  }
})();

if (args.jobs.length === 0) {
  fail(`give 1–5 live posting URLs:\n\n${USAGE}`);
}

const postings = args.jobs.map((job) => {
  const posting = atsPostingFromUrl(job, args.family ?? undefined);

  return posting ?? fail(`not a supported posting URL: ${job}`);
});

const profileText = (() => {
  try {
    return readFileSync(args.profilePath, "utf8");
  } catch {
    return fail(
      `no profile at ${args.profilePath}; copy docs/proofs/s1-profile.example.json there and fill it in`,
    );
  }
})();

const { profile, resumePath } = (() => {
  try {
    return parseS1Profile(profileText);
  } catch (error) {
    return fail(
      `the profile at ${args.profilePath} is invalid: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
})();

const resumeFile = resolve(expandHome(args.resumePath ?? resumePath));

const resumeBytes = (() => {
  try {
    return new Uint8Array(readFileSync(resumeFile));
  } catch {
    return fail(`cannot read the resume at ${resumeFile}`);
  }
})();

if (!camoufoxBuildInstalled()) {
  fail(
    `the pinned Camoufox build ${CAMOUFOX_BROWSER_BUILD} is not installed; run: bunx camoufox fetch ${CAMOUFOX_BROWSER_SPECIFIER}`,
  );
}

mkdirSync(args.outDir, { recursive: true });

const driver = new CamoufoxDriver({
  headless: args.virtual ? "virtual" : false,
  os: "linux",
  profileDir: join(args.outDir, "camoufox-profile"),
  windowSize: [1280, 900],
});

const selectors = new Map<Ats, string>();

for (const ats of ATS_VALUES) {
  const adapter = adapterFor(ats);

  if (adapter !== null && ats !== "workday" && ats !== "successfactors") {
    selectors.set(ats, adapter.formSelector);
  }
}

const reader = createEngineFormReaders({
  browser: createBrowserFormReader(async (url) => await driver.open(url), {
    selectorFor: (ats) => selectors.get(ats) ?? null,
  }),
});

const postingsWithCountry = postings.map((posting) => ({
  ...posting,
  country: args.country,
}));

write(`ATS fill-only rehearsal: ${String(postings.length)} posting(s)`);

write(
  `Profile: ${basename(args.profilePath)} (${String(Object.keys(profile.facts).length)} fact keys)`,
);

write(`Resume: ${basename(resumeFile)}`);

write(`Output: ${args.outDir}`);

write(
  "No submit control is clicked; a submitting navigation to the board is blocked.",
);

write("");

const report = await (async () => {
  try {
    return await runAtsFillOnly({
      driver: {
        close: async () => {
          await driver.close();
        },
        open: async (url) => await driver.open(url),
      },
      outDir: args.outDir,
      postings: postingsWithCountry,
      profile: {
        ...profile,
        scopedFacts: profile.scopedFacts,
      },
      resume: { bytes: resumeBytes, filename: basename(resumeFile) },
      reader,
    });
  } finally {
    await driver.close().catch(() => undefined);
  }
})();

write(
  report.forms
    .map(
      (form) =>
        `${form.posting.ats}: ${form.error === null ? form.verification.outcome : `error at ${form.error.stage}`} (${String(form.filled)} filled)`,
    )
    .join("\n"),
);

write(`Report: ${join(args.outDir, "ats-report.json")}`);

write(`Screenshots: ${args.outDir}`);

if (!report.passed) {
  process.stderr.write(
    "ats-verify: one or more forms need attention; read ats-report.json\n",
  );
  process.exit(1);
}

write(
  "Rehearsal passed: every form read, no answer was wrong, and no submit was attempted.",
);

process.exit(0);
