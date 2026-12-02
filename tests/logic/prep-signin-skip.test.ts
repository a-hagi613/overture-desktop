/**
 * A session-gated family keeps its job `discovered` (`docs/SPEC.md` §6, §7.3, §8 step 2; issue #156).
 *
 * Workday and SuccessFactors show their application form only inside the tenant's candidate session. When prep's
 * browser lands on the sign-in/create-account page, nothing has been approved yet, so prep must never create an
 * account and must never turn the job into an error card: it leaves the application `discovered`, records a
 * value-free reason and counts it on Health. The card decision is issue #158.
 */

import { afterEach, describe, expect, test } from "bun:test";

import { eq } from "drizzle-orm";

import type { Ats } from "@overture/shared/ats";
import { jobs } from "@overture/shared/db/desktop-schema";

import { createPrepService } from "@overture/engine/prep/prep-service";
import type { LogFields } from "@overture/engine/obs/logger";
import type { FormReader } from "@overture/engine/prep/form";
import type { HttpSend } from "@overture/engine/prep/http";

import { createHarness } from "./engine-fixtures.ts";
import type { EngineHarness } from "./engine-fixtures.ts";

const harnesses: EngineHarness[] = [];

afterEach(() => {
  for (const engine of harnesses.splice(0)) {
    engine.close();
  }
});

const livePage: HttpSend = async () =>
  await Promise.resolve(
    new Response(
      '<html><body><form id="application_form"></form></body></html>',
      {
        status: 200,
      },
    ),
  );

/**
 * A family that answers "the tenant asks for a session" instead of a form.
 *
 * @param ats The family the reader speaks for.
 * @returns The stub reader.
 */
function sessionReader(ats: Ats): FormReader {
  return {
    read: async () =>
      await Promise.resolve({
        detail: `the ${ats} tenant asks the candidate to sign in`,
        kind: "sign_in_required" as const,
      }),
    supports: () => true,
  };
}

interface CapturedLog {
  event: string;
  fields: LogFields | undefined;
}

/**
 * Builds the prep service with a capturing log and the harness Health counters.
 *
 * @param engine The migrated harness.
 * @param ats The family the stub reader answers for.
 * @param logs The list the log line is captured into.
 * @returns The prep service under test.
 */
function prepWith(engine: EngineHarness, ats: Ats, logs: CapturedLog[]) {
  return createPrepService({
    ai: null,
    applications: engine.applications,
    clock: engine.clock,
    database: engine.database,
    health: engine.health,
    logger: {
      info: (event, fields) => {
        logs.push({ event, fields });
      },
    },
    reader: sessionReader(ats),
    send: livePage,
    store: engine.store,
    vault: engine.vault,
  });
}

describe("a form that needs a tenant session", () => {
  for (const ats of ["workday", "successfactors"] as const) {
    test(`leaves a ${ats} job discovered, logged and counted`, async () => {
      const engine = createHarness();
      const seeded = engine.seed({ ats, state: "discovered" });
      const logs: CapturedLog[] = [];
      const prep = prepWith(engine, ats, logs);

      harnesses.push(engine);

      expect(await prep.prepare(seeded.applicationId)).toBe("skipped");

      const detail = engine.applications.detail(seeded.applicationId);

      const job = engine.database.db
        .select({ tenant: jobs.tenant })
        .from(jobs)
        .where(eq(jobs.id, seeded.jobId))
        .get();

      expect(detail.state).toBe("discovered");
      expect(detail.answers).toEqual([]);
      expect(
        logs.filter((line) => line.event === "prep.signin_required"),
      ).toEqual([
        {
          event: "prep.signin_required",
          fields: { ats, tenant: job?.tenant ?? "" },
        },
      ]);
      expect(engine.health.snapshot().signInRequiredByAts[ats]).toBe(1);
      expect(job?.tenant).toBeTruthy();
    });
  }

  test("a session wall does not stop the next waiting job", async () => {
    const engine = createHarness();
    const logs: CapturedLog[] = [];

    // The Workday job is the newest, so the queue offers it first; the older Greenhouse job must still be read.
    engine.seedJob({
      ats: "greenhouse",
      firstSeenAt: "2026-12-01T09:00:00.000Z",
    });
    engine.seedJob({
      ats: "workday",
      firstSeenAt: "2026-12-01T10:00:00.000Z",
    });

    harnesses.push(engine);

    const prep = createPrepService({
      ai: null,
      applications: engine.applications,
      clock: engine.clock,
      database: engine.database,
      health: engine.health,
      logger: {
        info: (event, fields) => {
          logs.push({ event, fields });
        },
      },
      reader: {
        read: async (input) =>
          await Promise.resolve(
            input.ats === "workday"
              ? {
                  detail: "the workday tenant asks the candidate to sign in",
                  kind: "sign_in_required" as const,
                }
              : {
                  kind: "questions" as const,
                  plan: {
                    fields: [
                      {
                        fieldId: "name",
                        fieldName: "name",
                        fieldType: "text" as const,
                        label: "Full name",
                        options: [],
                        position: 0,
                        required: true,
                      },
                    ],
                    readPath: "ats_http_reader" as const,
                  },
                },
          ),
        supports: () => true,
      },
      send: livePage,
      store: engine.store,
      vault: engine.vault,
    });

    expect(await prep.prepareNext()).toBe("ready");

    const states = engine.applications
      .list()
      .map((application) => `${application.ats}:${application.state}`)
      .toSorted();

    expect(states).toEqual(["greenhouse:ready", "workday:discovered"]);
    expect(
      logs.filter((line) => line.event === "prep.signin_required"),
    ).toHaveLength(1);
  });

  test("does not count a form that reads normally", async () => {
    const engine = createHarness();
    const seeded = engine.seed({ ats: "workday", state: "discovered" });
    const logs: CapturedLog[] = [];

    harnesses.push(engine);

    const prep = createPrepService({
      ai: null,
      applications: engine.applications,
      clock: engine.clock,
      database: engine.database,
      health: engine.health,
      logger: {
        info: (event, fields) => {
          logs.push({ event, fields });
        },
      },
      reader: {
        read: async () =>
          await Promise.resolve({
            kind: "unavailable" as const,
            detail: "the tenant page answered 500",
          }),
        supports: () => true,
      },
      send: livePage,
      store: engine.store,
      vault: engine.vault,
    });

    expect(await prep.prepare(seeded.applicationId)).toBe("needs_you");
    expect(logs.some((line) => line.event === "prep.signin_required")).toBe(
      false,
    );
    expect(engine.health.snapshot().signInRequiredByAts).toEqual({});
    expect(engine.applications.detail(seeded.applicationId).state).toBe(
      "needs_you",
    );
  });
});
