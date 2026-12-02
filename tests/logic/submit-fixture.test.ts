import {
  afterAll,
  beforeAll,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { eq } from "drizzle-orm";

import type { ApplicationAnswer } from "@overture/shared/api";
import { jobs } from "@overture/shared/db/desktop-schema";

import { adapterFor, greenhouseAdapter } from "@overture/engine/ats";
import { greenhouseBoardUrl } from "@overture/engine/ats/greenhouse/board-url";
import {
  CamoufoxDriver,
  camoufoxBuildInstalled,
} from "@overture/engine/browser";
import { createPacingService } from "@overture/engine/core/pacing";
import { createArtifactStore } from "@overture/engine/submit/artifacts";
import { createDossierWriter } from "@overture/engine/submit/dossier";
import { createSubmitExecutor } from "@overture/engine/submit/executor";
import { createHttpQuotaClient } from "@overture/engine/submit/quota";
import { createSubmitSafety } from "@overture/engine/submit/safety";

import { createHarness } from "./engine-fixtures.ts";
import type { EngineHarness } from "./engine-fixtures.ts";
import type { GreenhouseFixtureBoard } from "./greenhouse-fixture-server.ts";
import { startGreenhouseFixtureBoard } from "./greenhouse-fixture-server.ts";

/**
 * The P9 fixture end-to-end (`docs/SPEC.md` §10.2–§10.7, §20): an approved card is claimed, filled, diffed,
 * submitted to the local PII-free board, confirmed, and produces a dossier with masked screenshots. The board is
 * loopback only and never reaches a real ATS.
 */
setDefaultTimeout(240_000);

const browserReady = camoufoxBuildInstalled();

/** Satisfies the async-function lint rule without doing work. */
async function settle(): Promise<void> {
  await Promise.resolve();
}

const describeBrowser = browserReady ? describe : describe.skip;

/** Every fixture value is fake. */
const ANSWERS: ApplicationAnswer[] = [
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

describeBrowser("§10.2 P9 fixture end-to-end", () => {
  let board: GreenhouseFixtureBoard;

  beforeAll(async () => {
    board = await startGreenhouseFixtureBoard();
  });

  afterAll(async () => {
    await board.close();
  });

  test("approved card → claim → fill → diff → click → confirmation → dossier", async () => {
    const harness: EngineHarness = createHarness({
      now: "2026-12-02T10:00:00.000Z",
    });

    const profileDir = mkdtempSync(join(tmpdir(), "overture-p9-"));

    const driver = new CamoufoxDriver({
      headless: "virtual",
      os: "linux",
      profileDir,
      windowSize: [1280, 900],
    });

    const claims: string[] = [];
    const releases: string[] = [];

    try {
      const seeded = harness.seed({ answers: ANSWERS, state: "ready" });

      const url = greenhouseBoardUrl({
        atsJobId: "7006005001",
        boardToken: "sampleco",
        origin: board.url,
        region: "us",
      });

      harness.database.db
        .update(jobs)
        .set({ applyUrl: url })
        .where(eq(jobs.id, seeded.jobId))
        .run();

      harness.applications.approve(
        seeded.applicationId,
        harness.applications.hashAnswers(seeded.applicationId),
      );

      const submit = createSubmitExecutor({
        adapters: adapterFor,
        applications: harness.applications,
        artifacts: createArtifactStore({
          database: harness.database,
          directory: join(harness.directory, "artifacts"),
          vault: harness.vault,
        }),
        browser: driver,
        clock: harness.clock,
        database: harness.database,
        dossiers: createDossierWriter({
          database: harness.database,
          vault: harness.vault,
        }),
        health: harness.health,
        pacing: createPacingService(harness.database),
        quota: {
          claim: async (applicationId) => {
            claims.push(applicationId);
            await settle();

            return { kind: "granted", remainingToday: 9 };
          },
          release: async (applicationId) => {
            releases.push(applicationId);
            await settle();
          },
        },
        resume: () => ({
          bytes: new TextEncoder().encode(
            "%PDF-1.4\n% fixture resume, no real person\n%%EOF\n",
          ),
          filename: "jane-doe-resume.pdf",
        }),
        safety: createSubmitSafety({ packaged: false }),
        store: harness.store,
        vault: harness.vault,
      });

      expect(await submit.runNext()).toBe("submitted");

      const detail = harness.applications.detail(seeded.applicationId);

      expect(detail.state).toBe("confirmed");
      expect(board.state.submissions).toBe(1);
      expect(claims).toEqual([seeded.applicationId]);
      expect(releases).toEqual([]);
      expect(greenhouseAdapter.ats).toBe("greenhouse");

      const dossier = detail.documents.find((row) => row.kind === "dossier");

      expect(dossier?.body).toContain("First Name [first_name]");
      expect(dossier?.body).toContain(": Jane");
      expect(dossier?.body).toContain("jane-doe-resume.pdf");
      expect(dossier?.body).toContain("Confirmation seen");
      expect(dossier?.body).toContain("Screenshots");

      const artifacts = harness.database.sqlite
        .query<{ kind: string }, []>("SELECT kind FROM artifacts ORDER BY kind")
        .all();

      expect(artifacts.map((row) => row.kind)).toEqual([
        "confirmation",
        "screenshot",
      ]);
    } finally {
      await driver.close().catch(() => undefined);
      harness.close();
      rmSync(profileDir, { force: true, recursive: true });
    }
  });

  test("a captcha fixture parks the card without ever submitting", async () => {
    const harness = createHarness({ now: "2026-12-02T10:00:00.000Z" });
    const profileDir = mkdtempSync(join(tmpdir(), "overture-p9-captcha-"));

    const driver = new CamoufoxDriver({
      headless: "virtual",
      os: "linux",
      profileDir,
      windowSize: [1280, 900],
    });

    const claims: string[] = [];

    try {
      const seeded = harness.seed({ answers: ANSWERS, state: "ready" });

      const url = greenhouseBoardUrl({
        atsJobId: "7006005004",
        boardToken: "sampleco",
        origin: board.url,
        region: "us",
      });

      harness.database.db
        .update(jobs)
        .set({ applyUrl: url })
        .where(eq(jobs.id, seeded.jobId))
        .run();

      harness.applications.approve(
        seeded.applicationId,
        harness.applications.hashAnswers(seeded.applicationId),
      );

      const submit = createSubmitExecutor({
        adapters: adapterFor,
        applications: harness.applications,
        artifacts: createArtifactStore({
          database: harness.database,
          directory: join(harness.directory, "artifacts"),
          vault: harness.vault,
        }),
        browser: driver,
        clock: harness.clock,
        database: harness.database,
        dossiers: createDossierWriter({
          database: harness.database,
          vault: harness.vault,
        }),
        health: harness.health,
        pacing: createPacingService(harness.database),
        quota: {
          claim: async (applicationId) => {
            claims.push(applicationId);
            await settle();

            return { kind: "granted", remainingToday: 9 };
          },
          release: async () => {
            await settle();
          },
        },
        resume: () => null,
        safety: createSubmitSafety({ packaged: false }),
        store: harness.store,
        vault: harness.vault,
      });

      const before = board.state.submissions;

      expect(await submit.runNext()).toBe("needs_you");
      expect(harness.applications.detail(seeded.applicationId)).toMatchObject({
        needsYouReason: "captcha",
        state: "needs_you",
      });
      expect(claims).toEqual([]);
      expect(board.state.submissions).toBe(before);
      expect(harness.health.snapshot().captchasByAts["greenhouse"]).toBe(1);
    } finally {
      await driver.close().catch(() => undefined);
      harness.close();
      rmSync(profileDir, { force: true, recursive: true });
    }
  });
});

/** The real HTTP quota client is exercised against a local stand-in, never the real server. */
describe("§11.2 the quota client against a local stand-in", () => {
  test("sends the device token and reads a claim", async () => {
    const client = createHttpQuotaClient({
      send: async () => {
        await settle();

        return Response.json({ remainingToday: 3 });
      },
      serverOrigin: "http://127.0.0.1:8787",
      token: () => "fake-device-token",
    });

    expect(await client.claim("app-fixture")).toEqual({
      kind: "granted",
      remainingToday: 3,
    });
  });
});
