import {
  afterAll,
  beforeAll,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";

import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { z } from "zod";

import { browserBuildReady } from "./browser-build.ts";
import { startGreenhouseFixtureBoard } from "./greenhouse-fixture-server.ts";
import type { GreenhouseFixtureBoard } from "./greenhouse-fixture-server.ts";
import { seedRecoveryApplication } from "./recovery-fixture.ts";
import type {
  SeedRecoveryOptions,
  SeededRecoveryApplication,
} from "./recovery-fixture.ts";

/**
 * §6 crash recovery with a real process (`docs/SPEC.md` §6, §10.2, §11.2).
 *
 * Each scenario drives the real submit executor from an approved card against the local Greenhouse fixture board,
 * `SIGKILL`s the whole process group at one intermediate state, then starts a second process that runs the same
 * recovery the engine runs at startup. The assertions are the spec's: interrupted fills go back to the queue and
 * never click twice, an interrupted submit is never retried, and a quota claim whose click never started is given
 * back exactly once.
 */
setDefaultTimeout(300_000);

const REPO = join(import.meta.dirname, "..", "..");
const CHILD = join(import.meta.dirname, "recovery-child.ts");

const describeBrowser = browserBuildReady ? describe : describe.skip;

const RecoveredSchema = z.object({
  applicationId: z.string().nullable(),
  attempt: z.number().int().min(0),
  clicks: z.number().int().min(0),
  eventKinds: z.array(z.string()),
  event: z.literal("recovered"),
  needsYouReason: z.string().nullable(),
  opens: z.number().int().min(0),
  state: z.string(),
});

const QuotaRecordSchema = z.object({
  applicationId: z.string(),
  kind: z.enum(["claim", "release"]),
  pid: z.string(),
});

type Recovered = z.infer<typeof RecoveredSchema>;

type QuotaRecord = z.infer<typeof QuotaRecordSchema>;

interface ScenarioResult {
  recovered: Recovered;
  quota: QuotaRecord[];
  /** How many form posts the fixture board received while this scenario ran. */
  submissions: number;
}

type Child = ReturnType<typeof Bun.spawn>;

function bunBinary(): string {
  const real = join(
    process.env["HOME"] ?? "/home/ubuntu",
    ".bun",
    "bin",
    "bun",
  );

  return existsSync(real) ? real : "bun";
}

async function delay(milliseconds: number): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

/**
 * Spawns one child slice in its own process group, so a kill takes its browser with it.
 * @param argv The child command line after the script path.
 * @returns The child and the text it prints.
 */
function spawnChild(argv: readonly string[]) {
  const child = Bun.spawn({
    cmd: [bunBinary(), CHILD, ...argv],
    cwd: REPO,
    detached: true,
    env: { ...process.env, DISPLAY: "" },
    stderr: "pipe",
    stdout: "pipe",
  });

  return {
    child,
    stderr: new Response(child.stderr).text(),
    stdout: new Response(child.stdout).text(),
  };
}

function killGroup(child: Child): void {
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch {
    // The process already exited.
  }
}

/**
 * Waits for the crash marker, one poll at a time.
 * @param marker The marker path.
 * @param child The running child.
 * @param deadline When to stop waiting.
 * @returns True when the child reached the point.
 */
async function markerAppeared(
  marker: string,
  child: Child,
  deadline: number,
): Promise<boolean> {
  if (existsSync(marker)) {
    return true;
  }

  if (child.exitCode !== null || Date.now() >= deadline) {
    return false;
  }

  await delay(25);

  return await markerAppeared(marker, child, deadline);
}

/**
 * Runs the executor until it freezes at the requested point, then kills the process group.
 * @param seeded The database to drive.
 * @param workDir The scratch folder shared with the recovery run.
 * @param quotaLog Where the quota client records claims and releases.
 * @param point The state or step to crash at.
 */
async function crashAt(
  seeded: SeededRecoveryApplication,
  workDir: string,
  quotaLog: string,
  point: string,
): Promise<void> {
  const marker = join(workDir, "crash.marker");

  const { child, stderr, stdout } = spawnChild([
    "crash",
    seeded.dbPath,
    Buffer.from(seeded.key).toString("base64"),
    workDir,
    quotaLog,
    point,
  ]);

  const reached = await markerAppeared(marker, child, Date.now() + 180_000);

  killGroup(child);
  await child.exited;

  const [out, error] = await Promise.all([stdout, stderr]);

  if (!reached) {
    throw new Error(`the engine never reached ${point}:\n${out}\n${error}`);
  }
}

function parseRecovered(output: string): Recovered {
  for (const line of output.split("\n")) {
    const trimmed = line.trim();

    if (!trimmed.startsWith("{")) {
      continue;
    }

    try {
      const parsed = RecoveredSchema.safeParse(JSON.parse(trimmed));

      if (parsed.success) {
        return parsed.data;
      }
    } catch {
      // A log line that is not JSON.
    }
  }

  throw new Error(`the recovery process printed no report:\n${output}`);
}

/**
 * Opens the crashed database and runs the startup recovery plus one executor wake.
 * @param seeded The crashed database.
 * @param workDir The scratch folder shared with the crash run.
 * @param quotaLog Where the quota client records claims and releases.
 * @returns What the recovery process found.
 */
async function recover(
  seeded: SeededRecoveryApplication,
  workDir: string,
  quotaLog: string,
): Promise<Recovered> {
  const { child, stderr, stdout } = spawnChild([
    "recover",
    seeded.dbPath,
    Buffer.from(seeded.key).toString("base64"),
    workDir,
    quotaLog,
  ]);

  const timer = setTimeout(() => {
    killGroup(child);
  }, 240_000);

  const code = await child.exited;

  clearTimeout(timer);

  const [out, error] = await Promise.all([stdout, stderr]);

  if (code !== 0) {
    throw new Error(
      `the recovery process exited with ${String(code)}:\n${out}\n${error}`,
    );
  }

  return parseRecovered(out);
}

function readQuota(path: string): QuotaRecord[] {
  if (!existsSync(path)) {
    return [];
  }

  return readFileSync(path, "utf8")
    .split("\n")
    .flatMap((line) => {
      if (line.trim() === "") {
        return [];
      }

      try {
        const parsed = QuotaRecordSchema.safeParse(JSON.parse(line));

        return parsed.success ? [parsed.data] : [];
      } catch {
        return [];
      }
    });
}

function claims(quota: readonly QuotaRecord[]): QuotaRecord[] {
  return quota.filter((record) => record.kind === "claim");
}

function releases(quota: readonly QuotaRecord[]): QuotaRecord[] {
  return quota.filter((record) => record.kind === "release");
}

let board: GreenhouseFixtureBoard;

beforeAll(async () => {
  board = await startGreenhouseFixtureBoard();
});

afterAll(async () => {
  await board.close();
});

/**
 * Seeds a fresh database, crashes it at one point and runs recovery against the same file.
 * @param options The seeded state and posting.
 * @param point The state or step to crash at; null skips the crash (for pure recovery rules).
 * @returns The recovery report, quota traffic and board submissions.
 */
async function scenario(
  options: Omit<SeedRecoveryOptions, "boardUrl">,
  point: string | null,
): Promise<ScenarioResult> {
  const seeded = seedRecoveryApplication({ boardUrl: board.url, ...options });
  const workDir = mkdtempSync(join(tmpdir(), "overture-m2-recovery-run-"));
  const quotaLog = join(workDir, "quota.jsonl");
  const before = board.state.submissions;

  try {
    if (point !== null) {
      await crashAt(seeded, workDir, quotaLog, point);
    }

    const recovered = await recover(seeded, workDir, quotaLog);

    return {
      quota: readQuota(quotaLog),
      recovered,
      submissions: board.state.submissions - before,
    };
  } finally {
    seeded.close();
    rmSync(workDir, { force: true, recursive: true });
  }
}

describeBrowser("§6 real-process crash recovery", () => {
  test("queued at the crash → the card is picked up after restart and submits once", async () => {
    const run = await scenario({}, "queued");

    expect(run.recovered.state).toBe("confirmed");
    expect(run.recovered.attempt).toBe(0);
    expect(run.recovered.clicks).toBe(1);
    expect(run.submissions).toBe(1);
    expect(claims(run.quota)).toHaveLength(1);
    expect(releases(run.quota)).toHaveLength(0);
  });

  test("filling at the crash → queued with attempt 1, then one clean submit", async () => {
    const run = await scenario({}, "filling");

    expect(run.recovered.state).toBe("confirmed");
    expect(run.recovered.attempt).toBe(1);
    expect(run.recovered.clicks).toBe(1);
    expect(run.submissions).toBe(1);
    expect(claims(run.quota)).toHaveLength(1);
    expect(releases(run.quota)).toHaveLength(0);
  });

  test("verifying at the crash → queued with attempt 1 and no quota touched before the claim", async () => {
    const run = await scenario({}, "verifying");

    expect(run.recovered.state).toBe("confirmed");
    expect(run.recovered.attempt).toBe(1);
    expect(run.recovered.clicks).toBe(1);
    expect(run.submissions).toBe(1);
    expect(claims(run.quota)).toHaveLength(1);
    expect(releases(run.quota)).toHaveLength(0);
  });

  test("submitting before the click → maybe_submitted, the claim is released, nothing is retried", async () => {
    const run = await scenario({}, "submitting");

    expect(run.recovered.state).toBe("maybe_submitted");
    expect(run.recovered.attempt).toBe(0);
    expect(run.recovered.clicks).toBe(0);
    expect(run.submissions).toBe(0);
    expect(run.recovered.eventKinds).toContain("quota.claim");
    expect(run.recovered.eventKinds).toContain("quota.released");
    expect(run.recovered.eventKinds).not.toContain("submit.clicking");
    expect(claims(run.quota)).toHaveLength(1);
    expect(releases(run.quota)).toHaveLength(1);
  });

  test("after the click before the confirmation → maybe_submitted, the claim stays, no second click", async () => {
    const run = await scenario({}, "clicked");

    expect(run.recovered.state).toBe("maybe_submitted");
    expect(run.recovered.attempt).toBe(0);
    expect(run.recovered.clicks).toBe(0);
    expect(run.submissions).toBe(1);
    expect(run.recovered.eventKinds).toContain("submit.clicking");
    expect(claims(run.quota)).toHaveLength(1);
    expect(releases(run.quota)).toHaveLength(0);
  });

  test("a captcha left by a crash is requeued with a fresh attempt and then confirmed", async () => {
    const run = await scenario(
      {
        approve: true,
        needsYouReason: "captcha",
        priorState: "verifying",
        state: "needs_you",
      },
      null,
    );

    expect(run.recovered.state).toBe("confirmed");
    expect(run.recovered.attempt).toBe(1);
    expect(run.recovered.clicks).toBe(1);
    expect(run.submissions).toBe(1);
    expect(releases(run.quota)).toHaveLength(0);
  });

  test("submitted but unconfirmed at the crash → confirmed on restart without another click", async () => {
    const run = await scenario({ state: "submitted" }, null);

    expect(run.recovered.state).toBe("confirmed");
    expect(run.recovered.clicks).toBe(0);
    expect(run.submissions).toBe(0);
    expect(claims(run.quota)).toHaveLength(0);
    expect(releases(run.quota)).toHaveLength(0);
  });

  test("a fourth interrupted fill asks the person instead of retrying", async () => {
    const run = await scenario({ attempt: 3, state: "verifying" }, null);

    expect(run.recovered.state).toBe("needs_you");
    expect(run.recovered.needsYouReason).toBe("adapter_error");
    expect(run.recovered.attempt).toBe(4);
    expect(run.recovered.clicks).toBe(0);
    expect(run.submissions).toBe(0);
    expect(claims(run.quota)).toHaveLength(0);
    expect(releases(run.quota)).toHaveLength(0);
  });
});
