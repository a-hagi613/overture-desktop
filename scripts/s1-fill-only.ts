/**
 * `bun run s1:fill-only` — the owner's proof S1 rehearsal (`docs/SPEC.md` §10.3–§10.5, §21).
 *
 * One command fills real Greenhouse forms from a profile file up to, never through, Submit. It opens the live
 * form in Camoufox, writes every approved answer and the resume, runs the pre-submit diff, screenshots the
 * filled form and stops. No submit control is ever clicked and every non-GET request to a Greenhouse host is
 * blocked, so nothing is sent from the machine that runs it.
 *
 * The profile file lives outside this repository (real facts never enter git). See
 * `docs/proofs/S1-fill-only.md` for the exact steps and what to record.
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
  greenhousePostingFromUrl,
  parseS1Profile,
  runS1FillOnly,
  summaryMarkdown,
} from "@overture/engine/proofs/s1-fill-only";
import type { S1Posting } from "@overture/engine/proofs/s1-fill-only";

interface Arguments {
  profilePath: string;
  outDir: string;
  jobs: string[];
  country: string | null;
  resumePath: string | null;
  virtual: boolean;
}

const USAGE = `Usage: bun run s1:fill-only --job <greenhouse-url> [--job <url> ...] [options]

A URL from any other supported family is handed to \`bun run ats:verify\` (the same rehearsal, every family).

Options:
  --profile <path>  Profile file (default: ~/.overture/s1-profile.json)
  --job <url>       A live Greenhouse posting URL, repeatable (3–5 is the proof)
  --country <iso>   Country for country-scoped facts, e.g. US (default: none)
  --resume <path>   Resume PDF (default: the profile's "resume")
  --out <dir>       Folder for the report and screenshots (default: ~/overture-s1-<date>)
  --virtual         Run the browser window on an Xvfb display (devbox only)
  --help            Show this text

Nothing is ever submitted: no submit control is clicked, and every non-GET request to a Greenhouse host is
blocked.`;

function expandHome(path: string) {
  return path.startsWith("~/") ? join(homedir(), path.slice(2)) : path;
}

function parseArguments(argv: readonly string[]): Arguments {
  let profilePath = join(homedir(), ".overture", "s1-profile.json");

  let outDir = join(
    homedir(),
    `overture-s1-${new Date().toISOString().replaceAll(/[:.]/gu, "-").slice(0, 19)}`,
  );

  const jobs: string[] = [];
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
        fail(`unknown option ${argument}; run with --help`);

        break;
      }
    }
  }

  return { country, jobs, outDir, profilePath, resumePath, virtual };
}

const write = (text: string) => process.stdout.write(`${text}\n`);

function fail(message: string): never {
  process.stderr.write(`s1-fill-only: ${message}\n`);
  process.exit(2);
}

if (process.argv.includes("--help")) {
  write(USAGE);
  process.exit(0);
}

const args = parseArguments(process.argv.slice(2));

if (args.jobs.length === 0) {
  fail(`give 3–5 live posting URLs:\n\n${USAGE}`);
}

// A URL from any other supported family is the same rehearsal over that family's reader. The every-family
// command owns the report; this Greenhouse proof is kept unchanged for the owner's recorded S1 run.
if (args.jobs.some((job) => greenhousePostingFromUrl(job) === null)) {
  const child = Bun.spawnSync({
    cmd: ["bun", "run", "scripts/ats-verify.ts", ...process.argv.slice(2)],
    stderr: "inherit",
    stdout: "inherit",
  });

  process.exit(child.exitCode);
}

const postings: S1Posting[] = [];

for (const job of args.jobs) {
  const posting = greenhousePostingFromUrl(job);

  if (posting === null) {
    fail(`not a Greenhouse posting URL: ${job}`);
  }

  postings.push({ ...posting, country: args.country });
}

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

const profileDir = join(args.outDir, "camoufox-profile");

write(`S1 fill-only rehearsal: ${String(postings.length)} posting(s)`);

write(
  `Profile: ${basename(args.profilePath)} (${String(Object.keys(profile.facts).length)} fact keys)`,
);

write(`Resume: ${basename(resumeFile)}`);

write(`Output: ${args.outDir}`);

write(
  "No submit control is clicked; every non-GET request to a Greenhouse host is blocked.",
);

write("");

const driver = new CamoufoxDriver({
  headless: args.virtual ? "virtual" : false,
  os: "linux",
  profileDir,
  windowSize: [1280, 900],
});

let report;

try {
  report = await runS1FillOnly({
    driver: {
      close: async () => {
        await driver.close();
      },
      open: async (url) => await driver.open(url),
    },
    outDir: args.outDir,
    postings,
    profile,
    resume: { bytes: resumeBytes, filename: basename(resumeFile) },
  });
} finally {
  await driver.close();
}

write(summaryMarkdown(report));

write(`Report: ${join(args.outDir, "s1-report.json")}`);

write(`Screenshots: ${args.outDir}`);

if (!report.passed) {
  process.stderr.write(
    "s1-fill-only: one or more forms need attention; read s1-report.json\n",
  );

  process.exit(1);
}

write(
  "S1 rehearsal passed: every form filled, the diff is clean, and no submit was attempted.",
);

process.exit(0);
