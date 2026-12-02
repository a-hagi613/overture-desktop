/**
 * A family whose form sits behind a person-only gate goes to Needs you (`docs/SPEC.md` §2, §6, §8 step 2).
 *
 * JOIN asks for a security check and an email sign-in, and isolved Hire and ApplicantPro ask the candidate to
 * verify an identity with an email or phone code. The engine never creates an account, solves the check or answers
 * a code, and it must not turn that gate into an `adapter_error`; the application waits for the person with a
 * plain reason. Submit keeps the open page for Live view.
 */

import { afterEach, describe, expect, test } from "bun:test";

import { createPrepService } from "@overture/engine/prep/prep-service";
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
 * A reader that reports the family's person-only gate instead of a form.
 *
 * @param detail The gate copy the family prints.
 * @param reason The `needs_you` reason the gate maps to.
 * @returns The stub reader.
 */
function gateReader(
  detail: string,
  reason: "login_failed" | "code_not_found" | "account_exists",
): FormReader {
  return {
    read: async () =>
      await Promise.resolve({
        detail,
        gate: { detail, reason },
        kind: "person_required" as const,
      }),
    supports: () => true,
  };
}

describe("a form behind a person-only gate", () => {
  for (const reason of [
    "login_failed",
    "code_not_found",
    "account_exists",
  ] as const) {
    test(`parks the card in needs_you(${reason}) with no adapter error`, async () => {
      const engine = createHarness();
      const seeded = engine.seed({ ats: "join_com", state: "discovered" });
      const detail = "the board asks the person to sign in before the form";

      harnesses.push(engine);

      const prep = createPrepService({
        ai: null,
        applications: engine.applications,
        clock: engine.clock,
        database: engine.database,
        health: engine.health,
        reader: gateReader(detail, reason),
        send: livePage,
        store: engine.store,
        vault: engine.vault,
      });

      expect(await prep.prepare(seeded.applicationId)).toBe("needs_you");

      const application = engine.applications.detail(seeded.applicationId);

      expect(application.state).toBe("needs_you");
      expect(application.needsYouReason).toBe(reason);
      expect(application.answers).toEqual([]);
    });
  }

  test("does not count a person gate as a tenant sign-in wall", async () => {
    const engine = createHarness();
    const seeded = engine.seed({ ats: "applicantpro", state: "discovered" });

    harnesses.push(engine);

    const prep = createPrepService({
      ai: null,
      applications: engine.applications,
      clock: engine.clock,
      database: engine.database,
      health: engine.health,
      reader: gateReader(
        "the board asks for an identity code before the form",
        "login_failed",
      ),
      send: livePage,
      store: engine.store,
      vault: engine.vault,
    });

    expect(await prep.prepare(seeded.applicationId)).toBe("needs_you");
    expect(engine.health.snapshot().signInRequiredByAts).toEqual({});
  });
});
