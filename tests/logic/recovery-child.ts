/**
 * One engine slice in its own process for the M2 crash-recovery proof (`docs/SPEC.md` §6, §10.2, §11.2).
 *
 * The crash run drives the real submit executor from an approved card, and at a requested point it writes a marker
 * and stops itself with `SIGSTOP`; the test then kills the whole process group with `SIGKILL`, exactly like a power
 * loss. The recovery run opens the same SQLite file, runs the same recovery `engine/src/index.ts` runs at startup,
 * wakes the executor once, and prints what it found so the test can compare it with the spec.
 *
 * Usage: bun tests/logic/recovery-child.ts <crash|recover> <dbPath> <keyBase64> <workDir> <quotaLog> [crashPoint]
 */

import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { eq } from "drizzle-orm";
import { z } from "zod";

import type { Page } from "playwright-core";

import { applications, events } from "@overture/shared/db/desktop-schema";

import { adapterFor } from "../../engine/src/ats/index.ts";
import { CamoufoxDriver } from "../../engine/src/browser/index.ts";
import type { ApplicationService } from "../../engine/src/core/applications.ts";
import { createApplicationService } from "../../engine/src/core/applications.ts";
import { systemClock } from "../../engine/src/core/clock.ts";
import { createEventBus } from "../../engine/src/core/event-bus.ts";
import { createPacingService } from "../../engine/src/core/pacing.ts";
import { createStore } from "../../engine/src/core/store.ts";
import { createVault, decodeMasterKey } from "../../engine/src/db/crypto.ts";
import { migrateEngineDatabase } from "../../engine/src/db/migrations.ts";
import { openEngineDatabase } from "../../engine/src/db/open.ts";
import { createArtifactStore } from "../../engine/src/submit/artifacts.ts";
import { createDossierWriter } from "../../engine/src/submit/dossier.ts";
import { createSubmitExecutor } from "../../engine/src/submit/executor.ts";
import type { SubmitExecutorDependencies } from "../../engine/src/submit/executor.ts";
import type { QuotaClient } from "../../engine/src/submit/quota.ts";
import { createSubmitSafety } from "../../engine/src/submit/safety.ts";
import { clickSubmit } from "../../engine/src/submit/submit-click.ts";

interface Settings {
  mode: "crash" | "recover";
  dbPath: string;
  key: string;
  workDir: string;
  quotaLog: string;
  crashPoint: string | null;
}

const BoardStateSchema = z.object({ submissions: z.number().int().min(0) });

const RunModeSchema = z.enum(["crash", "recover"]);

function parseSettings(argv: readonly string[]): Settings {
  const [mode, dbPath, key, workDir, quotaLog, crashPoint] = argv;
  const parsedMode = RunModeSchema.safeParse(mode);

  if (
    !parsedMode.success ||
    dbPath === undefined ||
    key === undefined ||
    workDir === undefined ||
    quotaLog === undefined
  ) {
    throw new Error(
      "usage: recovery-child <crash|recover> <db> <key> <dir> <quotaLog> [point]",
    );
  }

  return {
    crashPoint: crashPoint ?? null,
    dbPath,
    key,
    mode: parsedMode.data,
    quotaLog,
    workDir,
  };
}

function quotaClient(settings: Settings): QuotaClient {
  const record = (line: Record<string, string>): void => {
    appendFileSync(settings.quotaLog, `${JSON.stringify(line)}\n`, "utf8");
  };

  return {
    claim: async (applicationId) => {
      await Promise.resolve();
      record({ applicationId, kind: "claim", pid: String(process.pid) });

      return { kind: "granted", remainingToday: 9 };
    },
    release: async (applicationId) => {
      await Promise.resolve();
      record({ applicationId, kind: "release", pid: String(process.pid) });
    },
  };
}

const RESUME = new TextEncoder().encode(
  "%PDF-1.4\n% fixture resume, no real person\n%%EOF\n",
);

/**
 * Writes the crash marker and freezes the process until the test kills its group.
 * @param markerPath Where the marker goes.
 * @param point The state or step that was just reached.
 */
function freezeAt(markerPath: string, point: string): void {
  writeFileSync(markerPath, point, "utf8");
  process.kill(process.pid, "SIGSTOP");
}

/**
 * Wraps the application service so a transition to the requested state freezes the process after it committed.
 * @param service The real service.
 * @param crashPoint The state that should stop the process.
 * @param markerPath Where the marker goes.
 * @returns The same surface with the crash hook.
 */
function crashOnTransition(
  service: ApplicationService,
  crashPoint: string,
  markerPath: string,
): ApplicationService {
  return {
    ...service,
    transition: (id, request) => {
      const detail = service.transition(id, request);

      if (request.to === crashPoint) {
        freezeAt(markerPath, request.to);
      }

      return detail;
    },
  };
}

/**
 * Reads how many form posts the fixture board has recorded.
 * @param origin The board origin.
 * @returns The count, or null while the board cannot answer.
 */
async function boardSubmissions(origin: string): Promise<number | null> {
  try {
    const response = await fetch(`${origin}/__fixture__/state`);
    const parsed = BoardStateSchema.safeParse(await response.json());

    return parsed.success ? parsed.data.submissions : null;
  } catch {
    return null;
  }
}

/**
 * Polls the board a bounded number of times without blocking the event loop.
 * @param origin The board origin.
 * @param attempts How many more polls to make.
 * @param before The count observed before the click.
 * @returns True once the board recorded another post.
 */
async function pollBoard(
  origin: string,
  attempts: number,
  before: number,
): Promise<boolean> {
  if (attempts <= 0) {
    return false;
  }

  const count = await boardSubmissions(origin);

  if (count !== null && count > before) {
    return true;
  }

  await new Promise<void>((resolve) => {
    setTimeout(resolve, 100);
  });

  return await pollBoard(origin, attempts - 1, before);
}

/**
 * Builds the executor the real engine builds, with only the crash hook added.
 * @param settings The parsed command line.
 * @returns The executor and the pieces the report reads.
 */
function build(settings: Settings) {
  const database = openEngineDatabase(settings.dbPath);

  migrateEngineDatabase(database);

  const vault = createVault(decodeMasterKey(settings.key));

  const base = createApplicationService({
    bus: createEventBus(),
    clock: systemClock,
    database,
    vault,
  });

  const markerPath = join(settings.workDir, "crash.marker");

  const service =
    settings.mode === "crash" && settings.crashPoint !== null
      ? crashOnTransition(base, settings.crashPoint, markerPath)
      : base;

  const store = createStore({
    clock: systemClock,
    database,
    timeZone: "UTC",
    vault,
  });

  const driver = new CamoufoxDriver({
    headless: "virtual",
    os: "linux",
    profileDir: join(settings.workDir, `profile-${String(process.pid)}`),
    windowSize: [1280, 900],
  });

  let opens = 0;
  let clicks = 0;

  const submitClick = async (page: Page, formSelector: string) => {
    clicks += 1;

    const { origin } = new URL(page.url());

    const before =
      settings.crashPoint === "clicked" ? await boardSubmissions(origin) : null;

    const clicked = await clickSubmit(page, formSelector);

    if (settings.crashPoint === "clicked") {
      const submitted =
        before === null ? false : await pollBoard(origin, 100, before);

      if (!submitted) {
        throw new Error("the fixture board never recorded the form post");
      }

      freezeAt(markerPath, "clicked");
    }

    return clicked;
  };

  const dependencies: SubmitExecutorDependencies = {
    adapters: adapterFor,
    applications: service,
    artifacts: createArtifactStore({
      database,
      directory: join(settings.workDir, "artifacts"),
      vault,
    }),
    browser: {
      close: async () => {
        await driver.close();
      },
      input: async (event) => {
        await driver.input(event);
      },
      open: async (url) => {
        opens += 1;

        return await driver.open(url);
      },
      screencast: async (on, onFrame) => {
        await driver.screencast(on, onFrame);
      },
    },
    clock: systemClock,
    database,
    dossiers: createDossierWriter({ database, vault }),
    pacing: createPacingService(database),
    quota: quotaClient(settings),
    resume: () => ({ bytes: RESUME, filename: "jane-doe-resume.pdf" }),
    safety: createSubmitSafety({ packaged: false }),
    store,
    submitClick,
    vault,
  };

  const submit = createSubmitExecutor(dependencies);

  const report = (): void => {
    const rows = database.db
      .select({ kind: events.kind })
      .from(events)
      .where(eq(events.applicationId, "app-m2-recovery"))
      .all()
      .map((row) => row.kind);

    const application = database.db
      .select()
      .from(applications)
      .where(eq(applications.id, "app-m2-recovery"))
      .get();

    process.stdout.write(
      `${JSON.stringify({
        applicationId: application?.id ?? null,
        attempt: application?.attempt ?? 0,
        clicks,
        eventKinds: rows,
        event: "recovered",
        needsYouReason: application?.needsYouReason ?? null,
        opens,
        state: application?.state ?? "missing",
      })}\n`,
    );
  };

  return { database, driver, report, submit };
}

async function main(): Promise<void> {
  const settings = parseSettings(process.argv.slice(2));

  mkdirSync(settings.workDir, { recursive: true });

  const built = build(settings);

  try {
    if (settings.mode === "crash") {
      const result = await built.submit.runNext();

      // Reaching this line means the requested crash point never happened; the test treats it as a failure.
      process.stdout.write(
        `${JSON.stringify({ event: "no.crash", result })}\n`,
      );
      process.exitCode = 2;

      return;
    }

    await built.submit.recover();
    await built.submit.runNext();
    built.report();
  } finally {
    await built.driver.close().catch(() => undefined);
    built.database.close();
  }
}

if (import.meta.main) {
  await main();
}
