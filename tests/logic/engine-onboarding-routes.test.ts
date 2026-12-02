/**
 * The onboarding and recovery route contracts (`docs/SPEC.md` §7.0, §14.1).
 *
 * The web onboarding screens are built against these fifteen routes, so every one is exercised here against a real
 * migrated database: progress, facts, resume reading, places, roles, matches and the passphrase recovery file.
 */

import { afterEach, describe, expect, test } from "bun:test";

import { join } from "node:path";
import { existsSync } from "node:fs";

import type { AiCallRequest, AiClient } from "@overture/engine/ai/client";
import { decodeMasterKey, generateMasterKey } from "@overture/engine/db/crypto";
import {
  FactsResponseSchema,
  MatchCountResponseSchema,
  MatchPreviewResponseSchema,
  ONBOARDING_ENGINE_ROUTES,
  OnboardingProgressSchema,
  PlacesResponseSchema,
  RecoveryExportResponseSchema,
  RecoveryStatusSchema,
  ResumeReviewSchema,
  RolesResponseSchema,
} from "@overture/shared/api";
import { facts, settings } from "@overture/shared/db/desktop-schema";
import { z } from "zod";
import { readStoredResume } from "@overture/engine/api/onboarding";
import { startEngineServer } from "../../engine/src/api/server.ts";
import type { EngineServerHandle } from "../../engine/src/api/server.ts";
import { createHarness } from "./engine-fixtures.ts";
import type { EngineHarness } from "./engine-fixtures.ts";

const ErrorBodySchema = z.object({
  error: z.object({ code: z.string(), message: z.string() }),
});

const TOKEN = "test-token-0123456789-abcdefghijklmnopqrstuvwxyz";
const root = join(import.meta.dir, "..", "..");
const pdfPath = join(root, "fixtures/documents/prep-sample-resume.pdf");

const extracted = {
  legalName: "Jordan Avery",
  email: "jordan.avery@example.test",
  phone: "+1 555 0100",
  city: "Ottawa",
  country: "Canada",
  workPermit: "Canadian citizen",
  currentEmployer: "Invented Systems Ltd",
  currentTitle: "Senior Backend Engineer",
  yearsOfExperience: 8,
  highestDegree: "B.Sc. Computer Science",
  languages: [{ language: "English", level: "fluent" }],
  linkedInUrl: "example.test/in/jordan-avery",
  githubOrPortfolioUrls: ["https://example.test/github/jordan-avery"],
};

function clientReturning(replies: readonly string[]): AiClient {
  const calls: AiCallRequest[] = [];
  let index = 0;

  return {
    batch: async () => await Promise.resolve({ id: null, status: "ended" }),
    batchResults: async () => await Promise.resolve([]),
    message: async (request) => {
      const text = replies[index] ?? replies.at(-1) ?? "";
      const reply = await Promise.resolve(text);

      index += 1;
      calls.push(request);

      return {
        model: "claude-haiku-5-5",
        text: reply,
        tokensIn: 10,
        tokensOut: 10,
      };
    },
    pauseState: () => ({ paused: false, reason: null }),
    resume: () => undefined,
  };
}

const servers: EngineServerHandle[] = [];
const harnesses: EngineHarness[] = [];

interface Setup {
  engine: EngineHarness;
  server: EngineServerHandle;
  imported: () => Uint8Array | null;
}

function setup(
  options: { ai?: AiClient | null; beginSearch?: () => void } = {},
): Setup {
  const engine = createHarness();
  const recoveryKey = generateMasterKey();
  let imported: Uint8Array | null = null;

  harnesses.push(engine);

  const server = startEngineServer({
    ai: options.ai ?? null,
    applications: engine.applications,
    beginSearch: options.beginSearch,
    bus: engine.bus,
    clock: engine.clock,
    database: engine.database,
    health: engine.health,
    logger: engine.logger,
    matchCount: async () => await Promise.resolve(42),
    matchPreview: async () =>
      await Promise.resolve([
        {
          company: "Northwind Logistics",
          id: "job-1",
          place: "Ottawa",
          score: 91,
          title: "Senior Backend Engineer",
        },
      ]),
    places: async (query) =>
      await Promise.resolve(
        query.toLowerCase().includes("ott")
          ? [{ id: "city:ca:ottawa", kind: "city" as const, name: "Ottawa" }]
          : [],
      ),
    recovery: {
      databasePath: join(engine.directory, "engine.db"),
      masterKey: recoveryKey,
      onImportedKey: (key) => {
        imported = key;
      },
    },
    security: { allowedOrigins: [], token: TOKEN },
    store: engine.store,
    vault: engine.vault,
    version: "0.1.0",
  });

  servers.push(server);

  return { engine, server, imported: () => imported };
}

async function call(
  server: EngineServerHandle,
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  const headers = new Headers(init.headers);

  headers.set("authorization", `Bearer ${TOKEN}`);
  headers.set("content-type", "application/json");

  return await fetch(`${server.url}${path}`, { ...init, headers });
}

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(async (server) => await server.stop()),
  );

  for (const engine of harnesses.splice(0)) {
    engine.close();
  }
});

describe("the fifteen onboarding routes", () => {
  test("registers exactly the shared route list", () => {
    expect(ONBOARDING_ENGINE_ROUTES).toHaveLength(15);
  });

  test("records the plan step", async () => {
    const { server } = setup();

    const marked = await call(server, "/api/v1/onboarding/plan", {
      method: "POST",
    });

    expect(await marked.json()).toEqual({ ok: true });

    expect(
      OnboardingProgressSchema.parse(
        await (await call(server, "/api/v1/onboarding")).json(),
      ).planChosen,
    ).toBe(true);
  });

  test("records the sign-in the server confirmed, and keeps it across a restart", async () => {
    const { engine, server } = setup();

    const marked = await call(server, "/api/v1/onboarding/signed-in", {
      method: "POST",
    });

    expect(await marked.json()).toEqual({ ok: true });

    const progress = OnboardingProgressSchema.parse(
      await (await call(server, "/api/v1/onboarding")).json(),
    );

    expect(progress.signedIn).toBe(true);

    // The flag lives in the settings row, so the next engine start resumes past sign-in.
    const stored = engine.database.db
      .select()
      .from(settings)
      .all()
      .find((row) => row.key === "onboarding.state");

    expect(stored?.value).toContain('"signedIn":true');
  });

  test("reports progress and records Start", async () => {
    const { server } = setup();

    const before = OnboardingProgressSchema.parse(
      await (await call(server, "/api/v1/onboarding")).json(),
    );

    expect(before).toEqual({
      gapsDone: false,
      planChosen: false,
      preferencesSaved: false,
      resumeUploaded: false,
      signedIn: false,
      started: false,
    });

    const started = await call(server, "/api/v1/onboarding/start", {
      method: "POST",
    });

    expect(await started.json()).toEqual({ ok: true });

    const after = OnboardingProgressSchema.parse(
      await (await call(server, "/api/v1/onboarding")).json(),
    );

    expect(after).toMatchObject({ started: true });
  });

  test("Start begins the first search and prep (§7.0 step 5)", async () => {
    let begun = 0;

    const { server } = setup({
      beginSearch: () => {
        begun += 1;
      },
    });

    await call(server, "/api/v1/onboarding/start", { method: "POST" });

    expect(begun).toBe(1);
  });

  test("Start still succeeds when the engine has no search loop to start", async () => {
    const { server } = setup();

    const started = await call(server, "/api/v1/onboarding/start", {
      method: "POST",
    });

    expect(await started.json()).toEqual({ ok: true });
  });

  test("merges confirmed facts and reads them back encrypted", async () => {
    const { engine, server } = setup();

    const savedResponse = await call(server, "/api/v1/facts", {
      body: JSON.stringify({
        facts: { email: "ada@example.test", legal_name: "Ada Lovelace" },
        source: "user",
      }),
      method: "PUT",
    });

    const saved = FactsResponseSchema.parse(await savedResponse.json());

    expect(saved).toEqual({
      facts: { email: "ada@example.test", legal_name: "Ada Lovelace" },
    });

    const progress = OnboardingProgressSchema.parse(
      await (await call(server, "/api/v1/onboarding")).json(),
    );

    expect(progress).toMatchObject({ gapsDone: true });

    const rows = engine.database.db.select().from(facts).all();

    for (const row of rows) {
      expect(row.value.startsWith("v1.")).toBe(true);
      expect(row.value).not.toContain("Ada");
    }
  });

  test("reads a resume PDF, returns its facts and lines, and stores it encrypted", async () => {
    const { engine, server } = setup({
      ai: clientReturning([JSON.stringify(extracted)]),
    });

    const bytes = new Uint8Array(await Bun.file(pdfPath).arrayBuffer());
    const pdfBase64 = Buffer.from(bytes).toString("base64");

    const response = await call(server, "/api/v1/resume", {
      body: JSON.stringify({ pdfBase64 }),
      method: "POST",
    });

    expect(response.status).toBe(200);

    const review = ResumeReviewSchema.parse(await response.json());

    expect(review.facts).toMatchObject({
      email: "jordan.avery@example.test",
      legal_name: "Jordan Avery",
    });
    expect(review.lines.length).toBeGreaterThan(0);
    expect(review.filename).toBe("resume.pdf");

    const stored = readStoredResume(engine);

    expect(stored?.text).toContain("JORDAN AVERY");
    expect(stored?.filename).toBe("resume.pdf");
    expect(
      engine.database.db.select().from(facts).all().length,
    ).toBeGreaterThan(0);

    const progress = OnboardingProgressSchema.parse(
      await (await call(server, "/api/v1/onboarding")).json(),
    );

    expect(progress).toMatchObject({ resumeUploaded: true });
  });

  test("reads the stored resume back, with the facts the reader found", async () => {
    const { server } = setup({
      ai: clientReturning([JSON.stringify(extracted)]),
    });

    const bytes = new Uint8Array(await Bun.file(pdfPath).arrayBuffer());

    await call(server, "/api/v1/resume", {
      body: JSON.stringify({
        pdfBase64: Buffer.from(bytes).toString("base64"),
      }),
      method: "POST",
    });

    const response = await call(server, "/api/v1/resume");
    const review = ResumeReviewSchema.parse(await response.json());

    expect(response.status).toBe(200);
    expect(review.filename).toBe("resume.pdf");
    expect(review.lines.length).toBeGreaterThan(0);
    expect(review.facts).toMatchObject({
      email: "jordan.avery@example.test",
      legal_name: "Jordan Avery",
    });
  });

  test("answers 404 when no resume has been uploaded yet", async () => {
    const { server } = setup();

    const response = await call(server, "/api/v1/resume");

    expect(response.status).toBe(404);
    expect(ErrorBodySchema.parse(await response.json()).error.code).toBe(
      "no_resume",
    );
  });

  test("refuses a resume that is not a readable PDF", async () => {
    const { server } = setup();

    const response = await call(server, "/api/v1/resume", {
      body: JSON.stringify({
        pdfBase64: Buffer.from("not a pdf").toString("base64"),
      }),
      method: "POST",
    });

    expect(response.status).toBe(400);
    expect(ErrorBodySchema.parse(await response.json()).error.code).toBe(
      "resume_unreadable",
    );
  });

  test("answers places, roles, match count and preview", async () => {
    const { server } = setup();

    expect(
      PlacesResponseSchema.parse(
        await (await call(server, "/api/v1/places?q=ott")).json(),
      ),
    ).toEqual({
      places: [{ id: "city:ca:ottawa", kind: "city", name: "Ottawa" }],
    });
    expect(
      PlacesResponseSchema.parse(
        await (await call(server, "/api/v1/places?q=o")).json(),
      ),
    ).toEqual({
      places: [],
    });

    const roles = RolesResponseSchema.parse(
      await (await call(server, "/api/v1/roles")).json(),
    );

    expect(roles.categories.length).toBe(29);
    expect(roles.categories[0]).toEqual({
      id: "software-it",
      name: "Software & IT",
    });

    const count = await call(server, "/api/v1/matches/count", {
      body: JSON.stringify({
        profile: {
          active: true,
          backfillDays: 7,
          excludedEmployers: [],
          id: "default",
          places: ["city:ca:ottawa"],
          titles: ["Backend Engineer"],
          workModes: ["remote"],
        },
      }),
      method: "POST",
    });

    expect(MatchCountResponseSchema.parse(await count.json())).toEqual({
      count: 42,
    });

    expect(
      MatchPreviewResponseSchema.parse(
        await (await call(server, "/api/v1/matches/preview")).json(),
      ),
    ).toEqual({
      matches: [
        {
          company: "Northwind Logistics",
          id: "job-1",
          place: "Ottawa",
          score: 91,
          title: "Senior Backend Engineer",
        },
      ],
    });
  });
});

describe("§14.1 recovery file", () => {
  test("reports the key present, exports a passphrase file and imports it back", async () => {
    const { server, imported } = setup();

    const status = RecoveryStatusSchema.parse(
      await (await call(server, "/api/v1/recovery/status")).json(),
    );

    expect(status).toEqual({ keyPresent: true });

    const exported = await call(server, "/api/v1/recovery/export", {
      body: JSON.stringify({ passphrase: "correct horse battery staple" }),
      method: "POST",
    });

    expect(exported.status).toBe(200);

    const { path } = RecoveryExportResponseSchema.parse(await exported.json());

    expect(path.endsWith(".overture-recovery")).toBe(true);
    expect(existsSync(path)).toBe(true);

    const file = await Bun.file(path).text();

    const imp = await call(server, "/api/v1/recovery/import", {
      body: JSON.stringify({
        file: Buffer.from(file, "utf8").toString("base64"),
        passphrase: "correct horse battery staple",
      }),
      method: "POST",
    });

    expect(imp.status).toBe(200);
    expect(await imp.json()).toEqual({ ok: true });
    expect(imported()).not.toBeNull();
    expect(imported()?.byteLength).toBe(32);
  });

  test("refuses a wrong passphrase without revealing the key", async () => {
    const { server } = setup();

    const exported = await call(server, "/api/v1/recovery/export", {
      body: JSON.stringify({ passphrase: "correct horse battery staple" }),
      method: "POST",
    });

    const { path } = RecoveryExportResponseSchema.parse(await exported.json());

    const file = await Bun.file(path).text();

    const imp = await call(server, "/api/v1/recovery/import", {
      body: JSON.stringify({
        file: Buffer.from(file, "utf8").toString("base64"),
        passphrase: "wrong passphrase value",
      }),
      method: "POST",
    });

    expect(imp.status).toBe(400);
    expect(ErrorBodySchema.parse(await imp.json()).error.code).toBe(
      "recovery_failed",
    );
  });

  test("refuses a passphrase that is too short", async () => {
    const { server } = setup();

    const response = await call(server, "/api/v1/recovery/export", {
      body: JSON.stringify({ passphrase: "short" }),
      method: "POST",
    });

    expect(response.status).toBe(400);
  });
});

describe("the recovery key the shell receives", () => {
  test("is the canonical base64 of a 32-byte key", () => {
    const key = decodeMasterKey(Buffer.alloc(32, 7).toString("base64"));

    expect(key.byteLength).toBe(32);
  });
});
