/**
 * Shared fixtures for the P2 logic tests: a migrated temporary database, deterministic key and clock, and the
 * services wired exactly as the engine entry point wires them.
 */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type {
  ApplicationAnswer,
  ApplicationDocument,
} from "@overture/shared/api";
import type { Ats } from "@overture/shared/ats";
import {
  applications,
  companies,
  events,
  jobs,
} from "@overture/shared/db/desktop-schema";
import type { ApplicationState } from "@overture/shared/state-machine";

import { createApplicationService } from "../../engine/src/core/applications.ts";
import type { ApplicationService } from "../../engine/src/core/applications.ts";
import type { Clock } from "../../engine/src/core/clock.ts";
import { createEventBus } from "../../engine/src/core/event-bus.ts";
import type { EventBus } from "../../engine/src/core/event-bus.ts";
import { createPacingService } from "../../engine/src/core/pacing.ts";
import type { PacingService } from "../../engine/src/core/pacing.ts";
import { createStore } from "../../engine/src/core/store.ts";
import type { EngineStore } from "../../engine/src/core/store.ts";
import { createVault, generateMasterKey } from "../../engine/src/db/crypto.ts";
import type { Vault } from "../../engine/src/db/crypto.ts";
import { migrateEngineDatabase } from "../../engine/src/db/migrations.ts";
import { openEngineDatabase } from "../../engine/src/db/open.ts";
import type { EngineDatabase } from "../../engine/src/db/open.ts";
import { createHealthService } from "../../engine/src/obs/health.ts";
import type { HealthService } from "../../engine/src/obs/health.ts";
import { createLogger } from "../../engine/src/obs/logger.ts";
import type { Logger } from "../../engine/src/obs/logger.ts";
import {
  replaceAnswers,
  replaceDocuments,
} from "../../engine/src/core/answers.ts";

/** A clock tests can move by hand. */
export interface MutableClock extends Clock {
  set: (iso: string) => void;
}

/**
 * A clock fixed at one instant and movable between assertions.
 * @param iso The first instant.
 * @returns The mutable clock.
 */
export function mutableClock(iso: string): MutableClock {
  let current = new Date(iso);

  return {
    now: () => new Date(current),
    set: (next) => {
      current = new Date(next);
    },
  };
}

/** Everything one test needs, opened against a fresh temporary folder. */
export interface EngineHarness {
  directory: string;
  database: EngineDatabase;
  vault: Vault;
  clock: MutableClock;
  bus: EventBus;
  applications: ApplicationService;
  pacing: PacingService;
  store: EngineStore;
  health: HealthService;
  logger: Logger;
  timeZone: string;
  seed: (options: SeedOptions) => SeededApplication;
  /** A stored job with no application yet, exactly what a search leaves behind. */
  seedJob: (options?: SeedJobOptions) => SeededJob;
  close: () => void;
}

/** What a seeded application should look like. */
export interface SeedOptions {
  state: ApplicationState;
  ats?: Ats;
  company?: string;
  title?: string;
  place?: string | null;
  /** The employer's posting URL; defaults to an example URL named after the family. */
  applyUrl?: string;
  submittedAt?: string | null;
  stateChangedAt?: string;
  attempt?: number;
  answers?: readonly ApplicationAnswer[];
  documents?: readonly ApplicationDocument[];
  event?: { kind: string; at: string; data: string };
}

/** The ids of a seeded application. */
export interface SeededApplication {
  applicationId: string;
  jobId: string;
  companyId: string;
}

/** What a seeded job without an application looks like: what a search stores and prep then has to pick up. */
export interface SeedJobOptions {
  ats?: Ats;
  company?: string;
  title?: string;
  place?: string | null;
  /** The employer's posting URL; defaults to an example URL named after the family. */
  applyUrl?: string;
  /** When the search first stored it; the discovery queue takes the newest first. */
  firstSeenAt?: string;
  closedAt?: string | null;
}

/** The ids of a seeded job. */
export interface SeededJob {
  companyId: string;
  jobId: string;
}

/** The options a harness accepts. */
export interface HarnessOptions {
  now?: string;
  timeZone?: string;
}

/**
 * Creates a migrated database and every engine service against a fresh temporary folder.
 * @param options The first instant and the user's time zone.
 * @returns The harness; call `close` in `afterEach`.
 */
export function createHarness(options: HarnessOptions = {}): EngineHarness {
  const directory = mkdtempSync(join(tmpdir(), "overture-p2-"));
  const clock = mutableClock(options.now ?? "2026-12-01T10:00:00.000Z");
  const timeZone = options.timeZone ?? "UTC";
  const database = openEngineDatabase(join(directory, "engine.db"));

  migrateEngineDatabase(database);

  const vault = createVault(generateMasterKey());
  const bus = createEventBus();

  const applicationsService = createApplicationService({
    database,
    vault,
    clock,
    bus,
  });

  const store = createStore({ database, vault, clock, timeZone });
  const pacing = createPacingService(database);
  const health = createHealthService({ clock, version: "0.1.0" });
  const logger = createLogger({ directory: join(directory, "logs"), clock });

  let sequence = 0;

  const seedJob = (jobOptions: SeedJobOptions = {}): SeededJob => {
    sequence += 1;
    const idPart = String(sequence);
    const companyId = `company_${idPart}`;
    const jobId = `job_${idPart}`;
    const ats = jobOptions.ats ?? "greenhouse";

    database.db
      .insert(companies)
      .values({
        id: companyId,
        domain: `company-${idPart}.example.test`,
        name: jobOptions.company ?? `Example Company ${idPart}`,
      })
      .run();

    database.db
      .insert(jobs)
      .values({
        id: jobId,
        ats,
        tenant: `tenant-${idPart}`,
        postingId: `posting-${idPart}`,
        applyUrl:
          jobOptions.applyUrl ?? `https://${ats}.example.test/jobs/${idPart}`,
        companyId,
        title: jobOptions.title ?? "Platform Engineer",
        place: jobOptions.place ?? "Remote",
        firstSeenAt: jobOptions.firstSeenAt ?? clock.now().toISOString(),
        closedAt: jobOptions.closedAt ?? null,
      })
      .run();

    return { companyId, jobId };
  };

  const seed = (seedOptions: SeedOptions): SeededApplication => {
    const jobOptions: SeedJobOptions = {};

    if (seedOptions.ats !== undefined) {
      jobOptions.ats = seedOptions.ats;
    }

    if (seedOptions.company !== undefined) {
      jobOptions.company = seedOptions.company;
    }

    if (seedOptions.stateChangedAt !== undefined) {
      jobOptions.firstSeenAt = seedOptions.stateChangedAt;
    }

    if (seedOptions.place !== undefined) {
      jobOptions.place = seedOptions.place;
    }

    if (seedOptions.applyUrl !== undefined) {
      jobOptions.applyUrl = seedOptions.applyUrl;
    }

    if (seedOptions.title !== undefined) {
      jobOptions.title = seedOptions.title;
    }

    const { companyId, jobId } = seedJob(jobOptions);

    sequence += 1;
    const idPart = String(sequence);
    const applicationId = `app_${idPart}`;
    const at = seedOptions.stateChangedAt ?? clock.now().toISOString();

    database.db
      .insert(applications)
      .values({
        id: applicationId,
        jobId,
        state: seedOptions.state,
        stateChangedAt: at,
        submittedAt: seedOptions.submittedAt ?? null,
        attempt: seedOptions.attempt ?? 0,
      })
      .run();

    if (seedOptions.answers !== undefined) {
      replaceAnswers(
        { database, vault, clock },
        applicationId,
        seedOptions.answers,
      );
    }

    if (seedOptions.documents !== undefined) {
      replaceDocuments(
        { database, vault, clock },
        applicationId,
        seedOptions.documents,
      );
    }

    if (seedOptions.event !== undefined) {
      database.db
        .insert(events)
        .values({
          applicationId,
          at: seedOptions.event.at,
          kind: seedOptions.event.kind,
          data: seedOptions.event.data,
        })
        .run();
    }

    return { applicationId, jobId, companyId };
  };

  return {
    directory,
    database,
    vault,
    clock,
    bus,
    applications: applicationsService,
    pacing,
    store,
    health,
    logger,
    timeZone,
    seed,
    seedJob,
    close: () => {
      database.close();
      rmSync(directory, { recursive: true, force: true });
    },
  };
}
