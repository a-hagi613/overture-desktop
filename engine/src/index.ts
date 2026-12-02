/**
 * `@overture/engine` — the Bun process that does all the work on the user's computer (`docs/SPEC.md` §4.1).
 *
 * The Tauri shell spawns this file, writes one JSON handshake to stdin (port, API token, database key, database
 * path) and kills it on exit. Startup opens and migrates the database, applies the §6 crash recovery, starts the
 * loopback API and the scheduler, and watches the shell's process id so a shell crash cannot leave an orphan.
 */

import { dirname, join } from "node:path";

import { startParentWatchdog } from "./core/watchdog.ts";
import { createApplicationService } from "./core/applications.ts";
import { systemClock } from "./core/clock.ts";
import { createEventBus } from "./core/event-bus.ts";
import { createScheduler } from "./core/scheduler.ts";
import { createServices } from "./core/services.ts";
import { createStore } from "./core/store.ts";
import { createEngineSourceService } from "./sources/engine-source-service.ts";
import { createFreehireJobSource } from "./sources/freehire-client.ts";
import { createSearchService } from "./sources/search-service.ts";
import { createSourceStore } from "./sources/store.ts";
import { parseStartupConfig } from "./config.ts";
import { createVault, decodeMasterKey } from "./db/crypto.ts";
import { migrateEngineDatabase } from "./db/migrations.ts";
import { openEngineDatabase } from "./db/open.ts";
import { startEngineServer } from "./api/server.ts";
import type { ApiSecurityConfig } from "./api/security.ts";
import { createHealthService } from "./obs/health.ts";
import { createLogger } from "./obs/logger.ts";
import { APPLICATION_STATES, overtureUserAgent } from "@overture/shared";

export const ENGINE_PACKAGE = "P2";

/** The states the engine owns; exported so a later package's smoke test can check the import graph. */
export { APPLICATION_STATES as ENGINE_STATES } from "@overture/shared";

async function startFromStdin(): Promise<void> {
  const config = parseStartupConfig(await Bun.stdin.text());
  const clock = systemClock;
  const key = decodeMasterKey(config.dbKey);
  const database = openEngineDatabase(config.dbPath);

  migrateEngineDatabase(database);

  const vault = createVault(key);
  const bus = createEventBus();

  const logger = createLogger({
    directory: config.logsDir ?? join(dirname(config.dbPath), "logs"),
    clock,
  });

  const applications = createApplicationService({
    database,
    vault,
    clock,
    bus,
  });

  const timeZone =
    config.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;

  const store = createStore({ database, vault, clock, timeZone });

  const closableStates = new Set(
    APPLICATION_STATES.slice(0, APPLICATION_STATES.indexOf("submitting")),
  );

  const search = createSearchService({
    onJobClosed: (jobId) => {
      const application = applications
        .list()
        .find((row) => row.jobId === jobId);

      if (application === undefined || !closableStates.has(application.state)) {
        return;
      }

      applications.transition(application.id, {
        summary: "the posting is gone at re-check",
        to: "closed",
      });
    },
    profiles: () => store.getSearchProfiles(),
    source: createFreehireJobSource({
      userAgent: overtureUserAgent(config.version),
    }),
    store: createSourceStore(database.sqlite),
  });

  const health = createHealthService({ clock, version: config.version });
  const allowedOrigins = [...config.shellOrigins];

  const security: ApiSecurityConfig = {
    token: config.apiToken,
    allowedOrigins,
  };

  applications.recoverInterrupted();

  const server = startEngineServer({
    database,
    applications,
    store,
    health,
    logger,
    clock,
    version: config.version,
    security,
    bus,
    port: config.port,
  });

  allowedOrigins.push(server.url, server.url.replace("127.0.0.1", "localhost"));

  const scheduler = createScheduler({
    services: createServices({
      sources: createEngineSourceService(search),
    }),
    clock,
  });

  const watchdog = startParentWatchdog({
    parentPid: config.parentPid ?? process.ppid,
  });

  scheduler.start();

  logger.info("engine.ready", {
    port: server.port,
    version: config.version,
  });
  process.stdout.write(
    `${JSON.stringify({ event: "engine.ready", port: server.port, url: server.url })}\n`,
  );

  let stopping = false;

  const shutdown = async (): Promise<void> => {
    if (stopping) {
      return;
    }

    stopping = true;
    scheduler.stop();
    watchdog.stop();
    await server.stop();
    database.close();
    logger.info("engine.stopped");
  };

  const handleSignal = async (): Promise<void> => {
    await shutdown();
    process.exit(0);
  };

  process.on("SIGINT", () => {
    void handleSignal();
  });
  process.on("SIGTERM", () => {
    void handleSignal();
  });
}

if (import.meta.main) {
  await startFromStdin();
}
