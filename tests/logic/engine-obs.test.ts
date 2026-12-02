import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { HealthResponseSchema } from "@overture/shared/api";

import { buildDiagnosticsBundle } from "../../engine/src/obs/diagnostics.ts";
import { databaseStatus } from "../../engine/src/obs/health.ts";
import { createLogger, redactLogFields } from "../../engine/src/obs/logger.ts";
import { createHarness } from "./engine-fixtures.ts";
import type { EngineHarness } from "./engine-fixtures.ts";

const harnesses: EngineHarness[] = [];

function harness(): EngineHarness {
  const created = createHarness();

  harnesses.push(created);

  return created;
}

afterEach(() => {
  for (const created of harnesses.splice(0)) {
    created.close();
  }
});

describe("§17 NDJSON logs", () => {
  test("writes one JSON object per line and rotates by day", () => {
    const engine = harness();
    const firstFile = engine.logger.currentFile();

    engine.logger.info("engine.ready", { port: 41_000 });
    engine.clock.set("2026-12-02T09:00:00.000Z");
    engine.logger.warn("source.poll_failed", { retryAfterSeconds: 30 });

    expect(firstFile).not.toBe(engine.logger.currentFile());
    expect(existsSync(firstFile)).toBe(true);

    const lines = readFileSync(firstFile, "utf8")
      .split("\n")
      .filter((line) => line.length > 0);

    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? "{}")).toMatchObject({
      event: "engine.ready",
      level: "info",
      port: 41_000,
    });
  });

  test("keeps seven days of files and deletes older ones", () => {
    const engine = harness();
    const directory = join(engine.directory, "logs");

    writeFileSync(join(directory, "engine-2026-11-20.ndjson"), "{}\n");
    writeFileSync(join(directory, "engine-2026-11-28.ndjson"), "{}\n");

    engine.logger.info("rotation.check");

    expect(existsSync(join(directory, "engine-2026-11-20.ndjson"))).toBe(false);
    expect(existsSync(join(directory, "engine-2026-11-28.ndjson"))).toBe(true);
  });

  test("redacts every sensitive field before a value is written", () => {
    const engine = harness();

    engine.logger.info("card.approved", {
      answerCount: 2,
      value: "Ada Lovelace",
      answers: "Ada Lovelace",
      password: "hunter2",
      apiToken: "token",
      resumeText: "My real resume",
      applicationId: "app_1",
    });

    const raw = readFileSync(engine.logger.currentFile(), "utf8");

    expect(raw).not.toContain("Ada Lovelace");
    expect(raw).not.toContain("hunter2");
    expect(raw).not.toContain("My real resume");
    expect(raw).toContain("[redacted]");
    expect(raw).toContain("app_1");
    expect(raw).toContain("answerCount");

    expect(redactLogFields({ value: "x" })).toEqual({ value: "[redacted]" });
  });
});

describe("§17 health counters", () => {
  test("records polls, drops and captchas and answers the health contract", () => {
    const engine = harness();

    engine.health.recordPoll(
      { found: 12, dropped: 2 },
      new Date("2026-12-01T09:30:00.000Z"),
    );
    engine.health.recordDrop("identity_failed");
    engine.health.recordCaptcha("greenhouse");
    engine.health.recordCaptcha("greenhouse");

    const snapshot = engine.health.snapshot();

    expect(snapshot.jobsFound).toBe(12);
    expect(snapshot.jobsDropped).toBe(3);
    expect(snapshot.dropsByReason.identity_failed).toBe(1);
    expect(snapshot.captchasByAts.greenhouse).toBe(2);
    expect(snapshot.lastFreehirePollAt).toBe("2026-12-01T09:30:00.000Z");

    const response = HealthResponseSchema.parse(
      engine.health.response(engine.database.sqlite),
    );

    expect(response.ok).toBe(true);
    expect(response.database).toBe("ok");
    expect(response.lastFreehirePollAt).toBe("2026-12-01T09:30:00.000Z");
    expect(databaseStatus(engine.database.sqlite)).toBe("ok");
  });

  test("reports uptime from the engine clock", () => {
    const engine = harness();

    engine.clock.set("2026-12-01T10:00:30.000Z");

    expect(
      HealthResponseSchema.parse(engine.health.response(engine.database.sqlite))
        .uptimeSeconds,
    ).toBe(30);
  });
});

describe("§16 diagnostics bundle", () => {
  test("pseudonymises PII and lists what it removed", () => {
    const engine = harness();

    const seeded = engine.seed({
      state: "ready",
      company: "Secret Employer Ltd",
      title: "Head of Platform",
      place: "Berlin",
      answers: [
        {
          fieldId: "f_name",
          label: "Full name",
          value: "Ada Lovelace",
          source: "fact",
          flagged: false,
        },
      ],
      documents: [
        { kind: "cover_letter", body: "Dear hiring team, I am Ada." },
      ],
    });

    const dependencies = {
      database: engine.database,
      applications: engine.applications,
      store: engine.store,
      health: engine.health,
      logger: engine.logger,
      clock: engine.clock,
      version: "0.1.0",
      timeZone: engine.timeZone,
    };

    const first = buildDiagnosticsBundle(dependencies, {
      includeScreenshots: false,
      includeTrace: false,
    });

    const second = buildDiagnosticsBundle(dependencies, {
      includeScreenshots: false,
      includeTrace: false,
    });

    const serialised = JSON.stringify(first);

    expect(serialised).not.toContain("Ada Lovelace");
    expect(serialised).not.toContain("Dear hiring team");
    expect(serialised).not.toContain("Secret Employer Ltd");
    expect(serialised).not.toContain("Berlin");
    expect(first.applications[0]?.company).toMatch(/^company_/u);
    expect(first.applications[0]?.company).toBe(
      second.applications[0]?.company,
    );
    expect(first.applications[0]?.id).toBe(seeded.applicationId);
    expect(first.applications[0]?.answers[0]?.fieldId).toBe("f_name");
    expect(first.removed).toContain("answers.value (typed into applications)");
    expect(first.removed).toContain("screenshots (not requested)");
    expect(first.removed).toContain("Playwright traces (not requested)");
    expect(first.attachments).toEqual([]);
  });

  test("includes attachments only when the user asks for them", () => {
    const engine = harness();
    const seeded = engine.seed({ state: "ready" });

    engine.database.sqlite.run(
      "INSERT INTO artifacts (id, application_id, kind, path, bytes) VALUES ('art_1', ?, 'screenshot', 'secret/path.png', 1024)",
      [seeded.applicationId],
    );

    const dependencies = {
      database: engine.database,
      applications: engine.applications,
      store: engine.store,
      health: engine.health,
      logger: engine.logger,
      clock: engine.clock,
      version: "0.1.0",
      timeZone: engine.timeZone,
    };

    const without = buildDiagnosticsBundle(dependencies, {
      includeScreenshots: false,
      includeTrace: false,
    });

    const withAttachments = buildDiagnosticsBundle(dependencies, {
      includeScreenshots: true,
      includeTrace: true,
    });

    expect(without.attachments[0]?.included).toBe(false);
    expect(withAttachments.attachments[0]?.included).toBe(true);
    expect(JSON.stringify(withAttachments)).not.toContain("secret/path.png");
  });
});

describe("§17 logger construction", () => {
  test("creates its directory and reads recent lines", () => {
    const engine = harness();

    const logger = createLogger({
      directory: join(engine.directory, "fresh-logs"),
      clock: engine.clock,
      prefix: "engine",
    });

    logger.info("one");
    logger.error("two", { code: 500 });

    expect(logger.readRecent(10)).toHaveLength(2);
    expect(logger.readRecent(1)).toHaveLength(1);
    expect(logger.readRecent(1)[0]).toContain('"event":"two"');
  });
});
