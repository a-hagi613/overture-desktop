/**
 * A seeded engine database for the M2 crash-recovery proof (`docs/SPEC.md` §6, §10.2).
 *
 * Every value is invented. The job points at the local Greenhouse fixture board through the same URL helper the
 * product uses, so the executor fills and submits only a loopback page.
 */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { eq } from "drizzle-orm";

import type { ApplicationAnswer } from "@overture/shared/api";
import {
  applications as applicationsTable,
  companies,
  events,
  jobs,
} from "@overture/shared/db/desktop-schema";
import type { ApplicationState } from "@overture/shared/state-machine";

import { greenhouseBoardUrl } from "../../engine/src/ats/greenhouse/board-url.ts";
import { createEncryptedTokenStore } from "../../engine/src/auth/token-store.ts";
import { createApplicationService } from "../../engine/src/core/applications.ts";
import type { Clock } from "../../engine/src/core/clock.ts";
import { createEventBus } from "../../engine/src/core/event-bus.ts";
import { replaceAnswers } from "../../engine/src/core/answers.ts";
import { createVault, generateMasterKey } from "../../engine/src/db/crypto.ts";
import { migrateEngineDatabase } from "../../engine/src/db/migrations.ts";
import { openEngineDatabase } from "../../engine/src/db/open.ts";

/** Fixture answers that match the standard Greenhouse fixture form. */
const RECOVERY_ANSWERS: readonly ApplicationAnswer[] = [
  {
    fieldId: "first_name",
    flagged: false,
    label: "First Name",
    required: true,
    source: "fact",
    value: "Jane",
  },
  {
    fieldId: "last_name",
    flagged: false,
    label: "Last Name",
    required: true,
    source: "fact",
    value: "Doe",
  },
  {
    fieldId: "email",
    flagged: false,
    label: "Email",
    required: true,
    source: "fact",
    value: "jane.doe@example.test",
  },
  {
    fieldId: "phone",
    flagged: false,
    label: "Phone",
    required: false,
    source: "fact",
    value: "5550100100",
  },
  {
    fieldId: "cover_letter_text",
    flagged: false,
    label: "Cover Letter",
    required: false,
    source: "writing",
    value: "I would like to join the sample team.",
  },
];

/** One seeded application, ready to be approved or already interrupted. */
export interface SeededRecoveryApplication {
  directory: string;
  dbPath: string;
  key: Uint8Array;
  applicationId: string;
  close: () => void;
}

/** What the seed may override. */
export interface SeedRecoveryOptions {
  /** The fixture board origin, for example `http://127.0.0.1:41234`. */
  boardUrl: string;
  /** The fixture posting id; defaults to the standard form. */
  postingId?: string;
  /** The state to leave the application in; defaults to `ready` (then approved). */
  state?: ApplicationState;
  /** The fill attempt counter to store. */
  attempt?: number;
  /** The needs_you reason to store, used with `state: "needs_you"`. */
  needsYouReason?: "captcha" | "adapter_error" | null;
  /** The state a seeded needs_you row asked from; its state event is written so resuming works. */
  priorState?: ApplicationState;
  /** The answers to store; defaults to the standard fixture form's answers. */
  answers?: readonly ApplicationAnswer[];
  /** A sealed desktop device token, so the engine's quota client can reach a stand-in server. */
  deviceToken?: string;
  /** The company and job title the UI shows. */
  company?: string;
  title?: string;
  /** Approve the seeded card; defaults to true only for `ready`. */
  approve?: boolean;
}

/**
 * Writes one application against the fixture board.
 * @param options The board origin, posting and state.
 * @returns The database path, its key and the seeded ids; closed so a child process can open it.
 */
export function seedRecoveryApplication(
  options: SeedRecoveryOptions,
): SeededRecoveryApplication {
  const directory = mkdtempSync(join(tmpdir(), "overture-m2-recovery-"));
  const dbPath = join(directory, "engine.db");
  const key = generateMasterKey();
  const database = openEngineDatabase(dbPath);

  migrateEngineDatabase(database);

  const vault = createVault(key);
  const clock: Clock = { now: () => new Date() };

  const applications = createApplicationService({
    bus: createEventBus(),
    clock,
    database,
    vault,
  });

  const at = clock.now().toISOString();
  const postingId = options.postingId ?? "7006005001";

  database.db
    .insert(companies)
    .values({
      domain: "sampleco.example.test",
      id: "company-m2-recovery",
      name: options.company ?? "Sample Company",
    })
    .run();

  database.db
    .insert(jobs)
    .values({
      applyUrl: greenhouseBoardUrl({
        atsJobId: postingId,
        boardToken: "sampleco",
        origin: options.boardUrl,
        region: "us",
      }),
      ats: "greenhouse",
      companyId: "company-m2-recovery",
      firstSeenAt: at,
      id: "job-m2-recovery",
      place: "Remote",
      postingId,
      tenant: "sampleco",
      title: options.title ?? "Data Analyst",
    })
    .run();

  database.db
    .insert(applicationsTable)
    .values({
      attempt: options.attempt ?? 0,
      id: "app-m2-recovery",
      jobId: "job-m2-recovery",
      needsYouReason: options.needsYouReason ?? null,
      state: options.state ?? "ready",
      stateChangedAt: at,
    })
    .run();

  if (options.priorState !== undefined) {
    if ((options.state ?? "ready") !== "needs_you") {
      throw new Error(
        "a seeded prior state needs the application in needs_you",
      );
    }

    const reason = options.needsYouReason;

    const data =
      reason === undefined || reason === null
        ? {
            from: options.priorState,
            priorState: options.priorState,
            to: "needs_you" as const,
          }
        : {
            from: options.priorState,
            priorState: options.priorState,
            reason,
            to: "needs_you" as const,
          };

    database.db
      .insert(events)
      .values({
        applicationId: "app-m2-recovery",
        at,
        data: JSON.stringify(data),
        kind: "state",
      })
      .run();
  }

  replaceAnswers(
    { clock, database, vault },
    "app-m2-recovery",
    options.answers ?? RECOVERY_ANSWERS,
  );

  const approve =
    options.approve ??
    (options.state === undefined || options.state === "ready");

  if (approve) {
    const hash = applications.hashAnswers("app-m2-recovery");

    if (options.state === undefined || options.state === "ready") {
      applications.approve("app-m2-recovery", hash);
    } else {
      // A card approved before a later interruption keeps the hash it was approved with.
      database.db
        .update(applicationsTable)
        .set({ approvedAt: at, approvedHash: hash })
        .where(eq(applicationsTable.id, "app-m2-recovery"))
        .run();
    }
  }

  if (options.deviceToken !== undefined) {
    createEncryptedTokenStore({ clock, database, vault }).set(
      options.deviceToken,
    );
  }

  database.close();

  return {
    applicationId: "app-m2-recovery",
    close: () => {
      rmSync(directory, { force: true, recursive: true });
    },
    dbPath,
    directory,
    key,
  };
}
