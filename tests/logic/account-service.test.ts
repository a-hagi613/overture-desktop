/**
 * The account service behind the route (`docs/design/workday-sf-accounts.md` §4.2, §4.3).
 *
 * The real service records the consent and the claim in one transaction, so a refusal leaves neither behind. The
 * scripted browser proves the ordering without a tenant.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { events } from "@overture/shared/db/desktop-schema";

import { AccountFlowError } from "../../engine/src/ats/accounts/flow.ts";
import type { TenantAccountPage } from "../../engine/src/ats/accounts/flow.ts";
import { createTenantAccountService } from "../../engine/src/ats/accounts/service.ts";
import { createAtsAccountStore } from "../../engine/src/ats/accounts/store.ts";
import type { FormRead } from "../../engine/src/prep/form.ts";
import type { EngineHarness, SeededApplication } from "./engine-fixtures.ts";
import { createHarness } from "./engine-fixtures.ts";

const FORM: FormRead = {
  kind: "questions",
  plan: { fields: [], readPath: "browser" },
};

/**
 * A page that accepts the create form, ticks the terms and reports a created account.
 *
 * @returns The page.
 */
function createdPage(): TenantAccountPage {
  return {
    acceptTerms: async () => await Promise.resolve(true),
    challenge: async () =>
      await Promise.resolve({ present: false, provider: null }),
    clickCreate: async () => await Promise.resolve(),
    close: async () => await Promise.resolve(),
    enterCode: async () => await Promise.resolve(true),
    fillAccount: async () => await Promise.resolve(true),
    followLink: async () => await Promise.resolve(),
    readForm: async () => await Promise.resolve(FORM),
    readOutcome: async () => await Promise.resolve("created"),
    signIn: async () => await Promise.resolve("created"),
    step: async () => await Promise.resolve({ kind: "account_form" }),
  };
}

describe("createTenantAccountService", () => {
  let harness: EngineHarness;
  let seeded: SeededApplication;
  let service: ReturnType<typeof createTenantAccountService>;

  beforeEach(() => {
    harness = createHarness({ now: "2026-12-01T10:00:00.000Z" });
    seeded = harness.seed({ ats: "workday", state: "discovered" });
    service = createTenantAccountService({
      browser: { open: async () => await Promise.resolve(createdPage()) },
      clock: harness.clock,
      database: harness.database,
      email: () => "alex@example.test",
      mail: { wait: async () => await Promise.resolve(null) },
      person: {
        liveView: async () => await Promise.resolve(true),
        requestCode: async () => await Promise.resolve(null),
      },
      recheck: async () => await Promise.resolve("alive" as const),
      store: createAtsAccountStore({
        clock: harness.clock,
        database: harness.database,
        vault: harness.vault,
      }),
    });
  });

  afterEach(() => {
    harness.close();
  });

  test("records consent and claim together, then reports creating and ready", async () => {
    const { run } = service.request(seeded.applicationId);

    expect(service.view(seeded.applicationId)?.state).toBe("creating");

    const result = await run;

    expect(result.outcome).toBe("created");
    expect(service.view(seeded.applicationId)?.state).toBe("ready");

    const kinds = harness.database.db
      .select()
      .from(events)
      .all()
      .map((row) => row.kind);

    expect(kinds).toContain("account_consent");
    expect(kinds).toContain("account_claim");
    expect(kinds).toContain("account_result");
  });

  test("a refusal rolls back the consent, so nothing claims or half-records", async () => {
    await service.request(seeded.applicationId).run;

    // The first request succeeded and wrote its rows; a second request is refused before writing anything new.
    const before = harness.database.db.select().from(events).all().length;

    const refused = (() => {
      try {
        service.request(seeded.applicationId);

        return null;
      } catch (error) {
        return error instanceof AccountFlowError ? error : null;
      }
    })();

    expect(refused).toBeInstanceOf(AccountFlowError);
    expect(harness.database.db.select().from(events).all()).toHaveLength(
      before,
    );
  });

  test("refuses an application that is no longer discovered", () => {
    const ready = harness.seed({ ats: "workday", state: "ready" });

    expect(() => service.request(ready.applicationId)).toThrow(
      AccountFlowError,
    );
  });
});
