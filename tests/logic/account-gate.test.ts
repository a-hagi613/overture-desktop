/**
 * The account consent gate (`docs/design/workday-sf-accounts.md` §4.2, §10 test order 1–2).
 *
 * One stored consent authorises exactly one creation for one job and tenant. Nothing creates an account without a
 * stored consent; a consent for another job or tenant is refused; a second use of the same consent is refused; and
 * the password is sealed in `ats_accounts` before any page opens.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { jobs } from "@overture/shared/db/desktop-schema";

import { createAtsAccountStore } from "../../engine/src/ats/accounts/store.ts";
import {
  AccountGateError,
  recordAccountConsent,
  requireAccountConsent,
} from "../../engine/src/ats/accounts/consent.ts";
import { writeAccountConsent } from "../../engine/src/ats/accounts/records.ts";
import {
  beginTenantAccount,
  createTenantAccount,
} from "../../engine/src/ats/accounts/flow.ts";
import type {
  TenantAccountPage,
  TenantAccountBrowser,
} from "../../engine/src/ats/accounts/flow.ts";
import type { EngineHarness, SeededApplication } from "./engine-fixtures.ts";
import { createHarness } from "./engine-fixtures.ts";

const NOW = "2026-12-01T10:00:00.000Z";

/** A page that records whether it was ever opened, so a refused gate can be proven to stay offline. */
let opened = 0;

/** A fake page and the events it observed. */
interface CleanPage {
  page: TenantAccountPage;
  events: string[];
  passwordSeen: () => string | null;
}

/**
 * A fake account page that reports a clean create and an application form.
 *
 * @returns The page and the events it observed.
 */
function cleanPage(): CleanPage {
  const events: string[] = [];
  let password: string | null = null;

  const page: TenantAccountPage = {
    acceptTerms: async () => {
      events.push("terms");

      return await Promise.resolve(true);
    },
    challenge: async () =>
      await Promise.resolve({ present: false, provider: null }),
    clickCreate: async () => {
      events.push("click");

      await Promise.resolve();
    },
    close: async () => await Promise.resolve(),
    enterCode: async () => await Promise.resolve(true),
    fillAccount: async (input) => {
      events.push("fill");
      const { password: generated } = input;
      password = generated;

      return await Promise.resolve(true);
    },
    followLink: async () => await Promise.resolve(),
    readForm: async () =>
      await Promise.resolve({ detail: "read", kind: "unavailable" as const }),
    readOutcome: async () => await Promise.resolve("created"),
    signIn: async () => await Promise.resolve("created"),
    step: async () => await Promise.resolve({ kind: "account_form" }),
  };

  return { events, page, passwordSeen: () => password };
}

/**
 * Awaits a promise and returns what it rejected with, so a test can assert a typed refusal.
 *
 * @param promise The promise expected to refuse.
 * @returns The rejection, or null when it resolved.
 */
async function rejectionOf(promise: Promise<unknown>): Promise<Error | null> {
  try {
    await promise;

    return null;
  } catch (error) {
    return error instanceof Error ? error : null;
  }
}

function browserOf(page: TenantAccountPage): TenantAccountBrowser {
  return {
    open: async () => {
      opened += 1;

      return await Promise.resolve(page);
    },
  };
}

describe("account consent gate", () => {
  let harness: EngineHarness;
  let seeded: SeededApplication;
  let store: ReturnType<typeof createAtsAccountStore>;
  let tenant: string;

  beforeEach(() => {
    opened = 0;
    harness = createHarness({ now: NOW });
    seeded = harness.seed({ ats: "workday", state: "discovered" });
    tenant =
      harness.database.db
        .select()
        .from(jobs)
        .all()
        .find((row) => row.id === seeded.jobId)?.tenant ?? "missing";
    store = createAtsAccountStore({
      clock: harness.clock,
      database: harness.database,
      vault: harness.vault,
    });
  });

  afterEach(() => {
    harness.close();
  });

  const consentFor = (
    applicationId: string,
    overrides: Partial<{
      ats: "workday" | "successfactors";
      tenant: string;
      jobId: string;
    }> = {},
  ) =>
    recordAccountConsent(
      { clock: harness.clock, database: harness.database },
      {
        applicationId,
        ats: overrides.ats ?? "workday",
        jobId: overrides.jobId ?? seeded.jobId,
        tenant: overrides.tenant ?? tenant,
        termsUrl: "https://sampleco.example.test/candidate-terms",
      },
    );

  test("refuses creation with no stored consent and never opens the browser", async () => {
    const { page } = cleanPage();

    const refused = await rejectionOf(
      createTenantAccount(
        {
          browser: browserOf(page),
          clock: harness.clock,
          database: harness.database,
          email: () => "alex@example.test",
          mail: { wait: async () => await Promise.resolve(null) },
          person: {
            liveView: async () => await Promise.resolve(true),
            requestCode: async () => await Promise.resolve(null),
          },
          recheck: async () => await Promise.resolve("alive" as const),
          store,
        },
        {
          applicationId: seeded.applicationId,
          consent: {
            applicationId: seeded.applicationId,
            ats: "workday",
            consentId: "forged",
            jobId: seeded.jobId,
            tenant,
            termsUrl: "https://sampleco.example.test/candidate-terms",
            at: NOW,
          },
        },
      ),
    );

    expect(refused).toBeInstanceOf(AccountGateError);
    expect(opened).toBe(0);
    expect(store.list()).toHaveLength(0);
  });

  test("refuses a consent stored for another tenant and never opens the browser", () => {
    const consent = {
      applicationId: seeded.applicationId,
      at: NOW,
      ats: "workday" as const,
      consentId: "other-tenant-consent",
      jobId: seeded.jobId,
      tenant: "otherco",
      termsUrl: "https://otherco.example.test/candidate-terms",
    };

    writeAccountConsent(harness.database, consent);

    const { page } = cleanPage();

    const refused = (() => {
      try {
        beginTenantAccount(
          {
            browser: browserOf(page),
            clock: harness.clock,
            database: harness.database,
            email: () => "alex@example.test",
            mail: { wait: async () => await Promise.resolve(null) },
            person: {
              liveView: async () => await Promise.resolve(true),
              requestCode: async () => await Promise.resolve(null),
            },
            recheck: async () => await Promise.resolve("alive" as const),
            store,
          },
          { applicationId: seeded.applicationId, consent },
        );

        return null;
      } catch (error) {
        return error;
      }
    })();

    expect(refused).toMatchObject({ code: "consent_mismatch" });

    expect(opened).toBe(0);
    expect(() =>
      requireAccountConsent(
        { database: harness.database },
        {
          applicationId: seeded.applicationId,
          ats: "workday",
          jobId: seeded.jobId,
          tenant,
        },
      ),
    ).toThrow(AccountGateError);
  });

  test("seals the password before the page opens", async () => {
    const consent = consentFor(seeded.applicationId);
    const { page } = cleanPage();
    let rowSeenOnOpen = false;

    const browser: TenantAccountBrowser = {
      open: async () => {
        opened += 1;
        rowSeenOnOpen = store.list().length === 1;

        return await Promise.resolve(page);
      },
    };

    await createTenantAccount(
      {
        browser,
        clock: harness.clock,
        database: harness.database,
        email: () => "alex@example.test",
        mail: { wait: async () => await Promise.resolve(null) },
        person: {
          liveView: async () => await Promise.resolve(true),
          requestCode: async () => await Promise.resolve(null),
        },
        recheck: async () => await Promise.resolve("alive" as const),
        store,
      },
      { applicationId: seeded.applicationId, consent },
    );

    expect(opened).toBe(1);
    expect(rowSeenOnOpen).toBe(true);
    expect(store.passwordFor("workday", tenant)).not.toBeNull();
  });

  test("one consent authorises exactly one attempt", () => {
    const consent = consentFor(seeded.applicationId);

    const dependencies = {
      browser: browserOf(cleanPage().page),
      clock: harness.clock,
      database: harness.database,
      email: () => "alex@example.test",
      mail: { wait: async () => await Promise.resolve(null) },
      person: {
        liveView: async () => await Promise.resolve(true),
        requestCode: async () => await Promise.resolve(null),
      },
      recheck: async () => await Promise.resolve("alive" as const),
      store,
    };

    beginTenantAccount(dependencies, {
      applicationId: seeded.applicationId,
      consent,
    });

    const secondUse = (() => {
      try {
        beginTenantAccount(dependencies, {
          applicationId: seeded.applicationId,
          consent,
        });

        return null;
      } catch (error) {
        return error;
      }
    })();

    expect(secondUse).toMatchObject({ code: "consent_used" });
  });

  test("a second claim loses the unique tenant insert instead of starting a second creation", () => {
    const consent = consentFor(seeded.applicationId);
    const second = consentFor(seeded.applicationId);

    const claimed = store.claim({
      ats: "workday",
      email: "alex@example.test",
      password: "test-only-password",
      tenant,
    });

    expect(claimed).not.toBeNull();
    expect(
      store.claim({
        ats: "workday",
        email: "alex@example.test",
        password: "test-only-other",
        tenant,
      }),
    ).toBeNull();
    // The two consents are distinct audit records; only the row insert decides the winner.
    expect(consent.consentId).not.toBe(second.consentId);
  });
});
