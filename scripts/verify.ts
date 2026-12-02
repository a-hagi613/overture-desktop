/**
 * `bun run verify` — every fast check the CI gate runs, in parallel (`docs/SPEC.md` §20).
 *
 * Each check is independent; the summary names any that failed and prints its full output, so one run shows
 * every fix. CI runs this exact command, so a green local run and a green gate mean the same thing.
 */

interface Check {
  name: string;
  command: readonly string[];
}

const checks: readonly Check[] = [
  { name: "lint", command: ["bun", "run", "lint"] },
  { name: "format", command: ["bun", "run", "fmt:check"] },
  { name: "typecheck", command: ["bun", "run", "check"] },
  // The unit check mirrors CI: the fast suite in one process and each Camoufox fixture in its own process, so a
  // local run cannot fail on browser suites closing each other while CI stays green.
  { name: "unit", command: ["bun", "run", "scripts/test-unit.ts"] },
  { name: "e2e", command: ["bun", "run", "e2e"] },
  {
    name: "private-files",
    command: ["bun", "run", "scripts/check-private-files.ts"],
  },
  { name: "lint-config", command: ["bun", "run", "lint:config"] },
  {
    name: "workflow-config",
    command: ["bun", "run", "scripts/workflow-config-guard.ts"],
  },
  {
    name: "copy-dist",
    command: ["bun", "run", "scripts/check-copy-dist.ts"],
  },
  {
    name: "bundle",
    command: ["bun", "run", "scripts/check-bundle-size.ts"],
  },
  {
    name: "design-scale",
    command: ["bun", "run", "scripts/design-scale-guard.ts"],
  },
  {
    name: "overture-parity",
    command: ["bun", "run", "scripts/overture-parity-guard.ts"],
  },
];

interface CheckResult {
  name: string;
  exitCode: number;
  stdout: string;
  stderr: string;
  seconds: number;
}

async function runCheck(check: Check): Promise<CheckResult> {
  const started = performance.now();

  const child = Bun.spawn({
    cmd: [...check.command],
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);

  return {
    name: check.name,
    exitCode,
    stdout,
    stderr,
    seconds: (performance.now() - started) / 1000,
  };
}

const started = performance.now();

// The bundle guard builds `web/dist`; the copy guard scans it, so that build runs first and alone.
const bundle = checks.find((check) => check.name === "bundle");
const rest = checks.filter((check) => check.name !== "bundle");

const bundleResult = bundle === undefined ? null : await runCheck(bundle);

const restResults = await Promise.all(
  rest.map(async (check) => runCheck(check)),
);

const results = [
  ...(bundleResult === null ? [] : [bundleResult]),
  ...restResults,
];

const total = (performance.now() - started) / 1000;

process.stdout.write(
  `verify: ${String(checks.length)} checks in ${total.toFixed(1)}s\n`,
);

for (const result of results) {
  const status = result.exitCode === 0 ? "ok" : "FAILED";

  process.stdout.write(
    `  ${status.padEnd(6)} ${result.name.padEnd(14)} ${result.seconds.toFixed(1)}s\n`,
  );

  if (result.exitCode !== 0) {
    process.stdout.write(`${result.stdout}${result.stderr}`);
  }
}

const failed = results.filter((result) => result.exitCode !== 0);

process.stdout.write(
  `verify: ${String(results.length - failed.length)} passed, ${String(failed.length)} failed\n`,
);

if (failed.length > 0) {
  process.exitCode = 1;
}
