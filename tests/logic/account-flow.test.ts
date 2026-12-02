/**
 * The `createTenantAccount` flow (`docs/design/workday-sf-accounts.md` §4–§8, §10 test order 3–6).
 *
 * Every test drives a scripted page; no test opens a browser or touches a tenant. Each test asserts an observable
 * outcome (the sealed row, the recorded event, the returned outcome) and never the order of internal calls.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { events, jobs } from "@overture/shared/db/desktop-schema";

import { createAtsAccountStore } from "../../engine/src/ats/accounts/store.ts";
import {
  AccountGateError,
  recordAccountConsent,
} from "../../engine/src/ats/accounts/consent.ts";
import {
  AccountFlowError,
  ACCOUNT_VERIFICATION_WAIT_MS,
  createTenantAccount,
} from "../../engine/src/ats/accounts/flow.ts";
import type {
  AccountRunResult,
  TenantAccountPage,
} from "../../engine/src/ats/accounts/flow.ts";
import type { FormRead } from "../../engine/src/prep/form.ts";
import type { EngineHarness, SeededApplication } from "./engine-fixtures.ts";
import { createHarness } from "./engine-fixtures.ts";

const NOW = "2026-12-01T10:00:00.000Z";

const FORM: FormRead = {
  kind: "questions",
  plan: { fields: [], readPath: "browser" },
};

/**
 * Awaits a promise and returns what it rejected with, so a test can assert on a typed refusal without relying on
 * the runner's `.rejects` timing.
 *
 * @param promise The promise expected to refuse.
 * @returns The rejection, or null when it resolved.
 */
async function rejectionOf(
  promise: Promise<unknown>,
): Promise<AccountFlowError | AccountGateError | null> {
  try {
    await promise;

    return null;
  } catch (error) {
    return error instanceof AccountFlowError ||
      error instanceof AccountGateError
      ? error
      : null;
  }
}

/** A scripted page: every step is a function the test can change, and calls are counted. */
interface ScriptedPage {
  page: TenantAccountPage;
  calls: string[];
  codes: string[];
  links: string[];
  password: () => string | null;
}

function scriptPage(
  overrides: Partial<{
    step: () => Awaited<ReturnType<TenantAccountPage["step"]>>;
    challenge: () => Awaited<ReturnType<TenantAccountPage["challenge"]>>;
    fill: boolean;
    terms: boolean;
    outcomes: Awaited<ReturnType<TenantAccountPage["readOutcome"]>>[];
    form: FormRead;
    signInOutcome: Awaited<ReturnType<TenantAccountPage["signIn"]>>;
  }> = {},
): ScriptedPage {
  const calls: string[] = [];
  const codes: string[] = [];
  const links: string[] = [];
  let password: string | null = null;
  const outcomes = [...(overrides.outcomes ?? ["created"])];

  const page: TenantAccountPage = {
    acceptTerms: async () => {
      calls.push("terms");

      return await Promise.resolve(overrides.terms ?? true);
    },
    challenge: async () => {
      calls.push("challenge");

      return await Promise.resolve(
        overrides.challenge?.() ?? { present: false, provider: null },
      );
    },
    clickCreate: async () => {
      calls.push("click");

      await Promise.resolve();
    },
    close: async () => await Promise.resolve(),
    enterCode: async (code) => {
      calls.push("code");
      codes.push(code);

      return await Promise.resolve(true);
    },
    fillAccount: async (input) => {
      calls.push("fill");
      const { password: generated } = input;
      password = generated;

      return await Promise.resolve(overrides.fill ?? true);
    },
    followLink: async (link) => {
      calls.push("link");
      links.push(link);

      await Promise.resolve();
    },
    readForm: async () => {
      calls.push("readForm");

      return await Promise.resolve(overrides.form ?? FORM);
    },
    readOutcome: async () => {
      calls.push("outcome");

      return await Promise.resolve(
        outcomes.length > 1
          ? (outcomes.shift() ?? "unknown")
          : (outcomes[0] ?? "unknown"),
      );
    },
    signIn: async () => {
      calls.push("signIn");

      return await Promise.resolve(overrides.signInOutcome ?? "created");
    },
    step: async () => {
      calls.push("step");

      return await Promise.resolve(
        overrides.step?.() ?? { kind: "account_form" },
      );
    },
  };

  return { calls, codes, links, page, password: () => password };
}

interface Setup {
  harness: EngineHarness;
  seeded: SeededApplication;
  store: ReturnType<typeof createAtsAccountStore>;
  tenant: string;
  dependencies: (
    page: TenantAccountPage,
  ) => Parameters<typeof createTenantAccount>[0];
}

function setup(
  options: { ats?: "workday" | "successfactors"; now?: string } = {},
): Setup {
  const harness = createHarness({ now: options.now ?? NOW });

  const seeded = harness.seed({
    ats: options.ats ?? "workday",
    company: "Sample Company",
    state: "discovered",
  });

  const store = createAtsAccountStore({
    clock: harness.clock,
    database: harness.database,
    vault: harness.vault,
  });

  const tenant =
    harness.database.db
      .select()
      .from(jobs)
      .all()
      .find((row) => row.id === seeded.jobId)?.tenant ?? "missing";

  return {
    harness,
    seeded,
    store,
    tenant,
    dependencies: (page) => ({
      browser: { open: async () => await Promise.resolve(page) },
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
    }),
  };
}

const consentFor = (setupValue: Setup) =>
  recordAccountConsent(
    {
      clock: setupValue.harness.clock,
      database: setupValue.harness.database,
    },
    {
      applicationId: setupValue.seeded.applicationId,
      ats: "workday",
      jobId: setupValue.seeded.jobId,
      tenant: setupValue.tenant,
      termsUrl: "https://sampleco.example.test/candidate-terms",
    },
  );

const runWith = async (
  setupValue: Setup,
  page: TenantAccountPage,
): Promise<AccountRunResult> =>
  await createTenantAccount(setupValue.dependencies(page), {
    applicationId: setupValue.seeded.applicationId,
    consent: consentFor(setupValue),
  });

const eventKinds = (harness: EngineHarness) =>
  harness.database.db
    .select()
    .from(events)
    .all()
    .map((row) => row.kind);

describe("createTenantAccount outcomes", () => {
  let value: Setup;

  beforeEach(() => {
    value = setup();
  });

  afterEach(() => {
    value.harness.close();
  });

  test("a created account keeps the row and returns the real form", async () => {
    const script = scriptPage();
    const result = await runWith(value, script.page);

    expect(result.outcome).toBe("created");
    expect(value.store.get("workday", value.tenant)).not.toBeNull();
    expect(eventKinds(value.harness)).toContain("account_result");
    expect(script.calls).toContain("click");
  });

  test("an existing account removes the just-generated row", async () => {
    const result = await runWith(
      value,
      scriptPage({ outcomes: ["account_exists"] }).page,
    );

    expect(result).toMatchObject({
      outcome: "needs_person",
      reason: "account_exists",
    });
    expect(value.store.get("workday", value.tenant)).toBeNull();
  });

  test("a refused sign-in keeps the row and never retries", async () => {
    const script = scriptPage({ outcomes: ["login_failed"] });
    const result = await runWith(value, script.page);

    expect(result).toMatchObject({
      outcome: "needs_person",
      reason: "login_failed",
    });
    expect(value.store.get("workday", value.tenant)).not.toBeNull();
    expect(script.calls.filter((call) => call === "click")).toHaveLength(1);
  });

  test("a refused password keeps the row and stops for the person", async () => {
    const result = await runWith(
      value,
      scriptPage({ outcomes: ["password_refused"] }).page,
    );

    expect(result).toMatchObject({
      outcome: "needs_person",
      reason: "login_failed",
    });
    expect(value.store.get("workday", value.tenant)).not.toBeNull();
  });

  test("terms not ticked is a pre-click failure that removes the row", async () => {
    const script = scriptPage({ terms: false });
    const result = await runWith(value, script.page);

    expect(result).toMatchObject({
      outcome: "failed",
      reason: "terms_not_accepted",
    });
    expect(value.store.get("workday", value.tenant)).toBeNull();
    expect(script.calls).not.toContain("click");
  });

  test("a robot check asks the person in Live view and keeps the job discovered", async () => {
    let asked = 0;

    const script = scriptPage({
      challenge: () => ({ present: true, provider: "recaptcha" }),
    });

    const dependencies = value.dependencies(script.page);

    dependencies.person.liveView = async () => {
      asked += 1;

      return await Promise.resolve(false);
    };

    const result = await createTenantAccount(dependencies, {
      applicationId: value.seeded.applicationId,
      consent: consentFor(value),
    });

    expect(asked).toBe(1);
    expect(result).toMatchObject({
      outcome: "needs_person",
      reason: "captcha",
    });
    expect(
      value.harness.applications.detail(value.seeded.applicationId).state,
    ).toBe("discovered");
    expect(script.calls).not.toContain("click");
    expect(value.store.get("workday", value.tenant)).toBeNull();
  });

  test("an unexpected page failure ends the claim instead of leaving it in flight", async () => {
    const script = scriptPage();

    script.page.step = async () =>
      await Promise.reject(new Error("driver died"));

    const result = await runWith(value, script.page);

    expect(result).toMatchObject({ outcome: "failed", reason: "unknown" });
    // The row stays (the account may exist), but the result row means the claim is no longer in flight.
    expect(value.store.get("workday", value.tenant)).not.toBeNull();
    expect(eventKinds(value.harness)).toContain("account_result");
  });

  test("a closed posting is a pre-click failure that removes the row", async () => {
    const dependencies = value.dependencies(scriptPage().page);
    dependencies.recheck = async () => await Promise.resolve("closed");

    const result = await createTenantAccount(dependencies, {
      applicationId: value.seeded.applicationId,
      consent: consentFor(value),
    });

    expect(result).toMatchObject({
      outcome: "failed",
      reason: "posting_closed",
    });
    expect(value.store.get("workday", value.tenant)).toBeNull();
  });
});

describe("createTenantAccount email verification", () => {
  let value: Setup;

  beforeEach(() => {
    value = setup();
  });

  afterEach(() => {
    value.harness.close();
  });

  test("types a code read from the user's mailbox", async () => {
    const script = scriptPage({ outcomes: ["verify_email", "created"] });
    const dependencies = value.dependencies(script.page);
    let since: Date | null = null;

    dependencies.mail = {
      wait: async (at) => {
        since = at;

        return await Promise.resolve({
          kind: "code" as const,
          value: "123456",
        });
      },
    };

    const result = await createTenantAccount(dependencies, {
      applicationId: value.seeded.applicationId,
      consent: consentFor(value),
    });

    expect(result.outcome).toBe("created");
    expect(script.codes).toEqual(["123456"]);
    expect(since).not.toBeNull();
    expect(value.store.get("workday", value.tenant)).not.toBeNull();
  });

  test("follows a verification link only from an allowlisted host", async () => {
    const script = scriptPage({ outcomes: ["verify_email", "created"] });
    const dependencies = value.dependencies(script.page);

    dependencies.mail = {
      wait: async () =>
        await Promise.resolve({
          kind: "link" as const,
          value: "https://myworkday.com/verify?token=fixture",
        }),
    };

    const result = await createTenantAccount(dependencies, {
      applicationId: value.seeded.applicationId,
      consent: consentFor(value),
    });

    expect(result.outcome).toBe("created");
    expect(script.links).toEqual([
      "https://myworkday.com/verify?token=fixture",
    ]);
  });

  test("never follows a link whose own host is not allowlisted", async () => {
    const script = scriptPage({ outcomes: ["verify_email", "unknown"] });
    const dependencies = value.dependencies(script.page);

    dependencies.mail = {
      wait: async () =>
        await Promise.resolve({
          kind: "link" as const,
          value: "https://evil.example.test/verify?token=fixture",
        }),
    };
    dependencies.person.requestCode = async () => await Promise.resolve(null);

    const result = await createTenantAccount(dependencies, {
      applicationId: value.seeded.applicationId,
      consent: consentFor(value),
    });

    expect(result).toMatchObject({
      outcome: "needs_person",
      reason: "code_not_found",
    });
    expect(script.links).toEqual([]);
    expect(value.store.get("workday", value.tenant)).not.toBeNull();
  });

  test("asks for a pasted code when the mailbox has no message", async () => {
    const script = scriptPage({ outcomes: ["verify_email", "created"] });
    const dependencies = value.dependencies(script.page);
    let asked = 0;

    dependencies.person.requestCode = async () => {
      asked += 1;

      return await Promise.resolve("654321");
    };

    const result = await createTenantAccount(dependencies, {
      applicationId: value.seeded.applicationId,
      consent: consentFor(value),
    });

    expect(asked).toBe(1);
    expect(result.outcome).toBe("created");
    expect(script.codes).toEqual(["654321"]);
    expect(
      value.harness.applications.detail(value.seeded.applicationId).state,
    ).toBe("discovered");
  });

  test("leaves the job discovered when no code arrives and nobody pastes one", async () => {
    const script = scriptPage({ outcomes: ["verify_email"] });
    const dependencies = value.dependencies(script.page);

    dependencies.person.requestCode = async () => await Promise.resolve(null);

    const result = await createTenantAccount(dependencies, {
      applicationId: value.seeded.applicationId,
      consent: consentFor(value),
    });

    expect(result).toMatchObject({
      outcome: "needs_person",
      reason: "code_not_found",
    });
    expect(
      value.harness.applications.detail(value.seeded.applicationId).state,
    ).toBe("discovered");
    expect(value.store.get("workday", value.tenant)).not.toBeNull();
  });

  test("waits ten minutes for a code", () => {
    expect(ACCOUNT_VERIFICATION_WAIT_MS).toBe(600_000);
  });
});

describe("createTenantAccount limits and leaks", () => {
  let value: Setup;

  beforeEach(() => {
    value = setup();
  });

  afterEach(() => {
    value.harness.close();
  });

  test("refuses a second consent at the same tenant on the same day without opening the browser", async () => {
    const first = scriptPage();

    expect((await runWith(value, first.page)).outcome).toBe("created");

    // The account row exists, so a second job at the tenant is refused as an existing account before the limits.
    value.store.remove("workday", value.tenant);
    value.harness.clock.set("2026-12-01T10:01:00.000Z");

    let opened = 0;
    const dependencies = value.dependencies(scriptPage().page);
    dependencies.browser = {
      open: async () => {
        opened += 1;

        return await Promise.reject(new Error("must not open"));
      },
    };

    const refused = await rejectionOf(
      createTenantAccount(dependencies, {
        applicationId: value.seeded.applicationId,
        consent: consentFor(value),
      }),
    );

    expect(refused).toMatchObject({ code: "account_rate_limited" });
    expect(opened).toBe(0);
  });

  test("refuses a creation inside the two-minute cooldown", async () => {
    const first = scriptPage();

    await runWith(value, first.page);
    value.store.remove("workday", value.tenant);
    // A second job at another tenant, seconds after the first creation.
    const second = value.harness.seed({ ats: "workday", state: "discovered" });

    const secondTenant =
      value.harness.database.db
        .select()
        .from(jobs)
        .all()
        .find((row) => row.id === second.jobId)?.tenant ?? "missing";

    value.harness.clock.set("2026-12-01T10:00:30.000Z");

    let opened = 0;
    const dependencies = value.dependencies(scriptPage().page);
    dependencies.browser = {
      open: async () => {
        opened += 1;

        return await Promise.reject(new Error("must not open"));
      },
    };

    const secondConsent = recordAccountConsent(
      { clock: value.harness.clock, database: value.harness.database },
      {
        applicationId: second.applicationId,
        ats: "workday",
        jobId: second.jobId,
        tenant: secondTenant,
        termsUrl: "https://secondco.example.test/terms",
      },
    );

    const refused = await rejectionOf(
      createTenantAccount(dependencies, {
        applicationId: second.applicationId,
        consent: secondConsent,
      }),
    );

    expect(refused).toMatchObject({ code: "account_rate_limited" });
    expect(opened).toBe(0);
  });

  test("the password appears in no event and no returned value", async () => {
    const script = scriptPage();
    const result = await runWith(value, script.page);
    const password = script.password();

    expect(password).not.toBeNull();

    const serialized = JSON.stringify({
      events: value.harness.database.db.select().from(events).all(),
      result,
    });

    expect(serialized).not.toContain(password ?? "missing");
  });

  test("the caps are rebuilt from durable rows after a restart", async () => {
    const first = scriptPage();

    await runWith(value, first.page);
    value.store.remove("workday", value.tenant);
    value.harness.clock.set("2026-12-01T10:00:30.000Z");

    // A fresh store and flow over the same database see the same consent and claim rows.
    const reopenedStore = createAtsAccountStore({
      clock: value.harness.clock,
      database: value.harness.database,
      vault: value.harness.vault,
    });

    const dependencies = value.dependencies(scriptPage().page);
    dependencies.store = reopenedStore;
    dependencies.browser = {
      open: async () => await Promise.reject(new Error("must not open")),
    };

    const refused = await rejectionOf(
      createTenantAccount(dependencies, {
        applicationId: value.seeded.applicationId,
        consent: consentFor(value),
      }),
    );

    expect(refused).toMatchObject({ code: "account_rate_limited" });
  });
});
