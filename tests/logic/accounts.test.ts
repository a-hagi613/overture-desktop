import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { atsAccounts } from "@overture/shared/db/desktop-schema";

import {
  accountRowId,
  createAtsAccountStore,
} from "../../engine/src/ats/accounts/store.ts";
import {
  ACCOUNT_PASSWORD_LENGTH,
  generateAccountPassword,
} from "../../engine/src/ats/accounts/password.ts";
import {
  classifyAccountText,
  fillAccountSignup,
  readAccountOutcome,
} from "../../engine/src/ats/accounts/signup.ts";
import {
  CamoufoxDriver,
  camoufoxBuildInstalled,
} from "@overture/engine/browser";
import { createVault, generateMasterKey } from "../../engine/src/db/crypto.ts";
import { migrateEngineDatabase } from "../../engine/src/db/migrations.ts";
import { openEngineDatabase } from "../../engine/src/db/open.ts";
import type { EngineDatabase } from "../../engine/src/db/open.ts";
import type { SuccessFactorsFixtureSite } from "./successfactors-fixture-server.ts";
import { startSuccessFactorsFixtureSite } from "./successfactors-fixture-server.ts";
import { fakeTenantPassword } from "./fake-credentials.ts";
import { mutableClock } from "./engine-fixtures.ts";
import type { WorkdayFixtureTenant } from "./workday-fixture-server.ts";
import { startWorkdayFixtureTenant } from "./workday-fixture-server.ts";

setDefaultTimeout(180_000);

const describeBrowser = camoufoxBuildInstalled() ? describe : describe.skip;

/**
 * A byte source that walks a fixed sequence, so a password is reproducible in a test.
 *
 * @param values The bytes to repeat.
 * @returns The byte source.
 */
const scriptedBytes =
  (values: readonly number[]) =>
  (count: number): Uint8Array =>
    new Uint8Array(
      Array.from(
        { length: count },
        (_unused, index) => values[index % values.length] ?? 7,
      ),
    );

describe("§12.1 generated account passwords", () => {
  test("is 16 characters with a lowercase, an uppercase and a digit", () => {
    const password = generateAccountPassword(scriptedBytes([5, 60, 120, 200]));

    expect(password).toHaveLength(ACCOUNT_PASSWORD_LENGTH);
    expect(/[a-z]/u.test(password)).toBe(true);
    expect(/[A-Z]/u.test(password)).toBe(true);
    expect(/[0-9]/u.test(password)).toBe(true);
  });

  test("avoids the characters a person confuses when a tenant prints them", () => {
    const password = generateAccountPassword(scriptedBytes([1, 2, 3, 4]));

    expect(password).not.toMatch(/[0O1lI]/u);
  });

  test("draws a different password each time from the same source", () => {
    let state = 12_345;

    const draw = () =>
      generateAccountPassword((count) => {
        const bytes = new Uint8Array(count);

        for (let index = 0; index < count; index += 1) {
          state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
          bytes[index] = state % 256;
        }

        return bytes;
      });

    const first = draw();

    expect(first).not.toBe(draw());
  });
});

describe("§14.1 ats_accounts store", () => {
  let directory: string;
  let database: EngineDatabase;
  let store: ReturnType<typeof createAtsAccountStore>;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "overture-p13-accounts-"));
    database = openEngineDatabase(join(directory, "engine.db"));
    migrateEngineDatabase(database);

    store = createAtsAccountStore({
      clock: mutableClock("2026-12-01T10:00:00.000Z"),
      database,
      vault: createVault(generateMasterKey()),
    });
  });

  afterEach(() => {
    database.close();
    rmSync(directory, { force: true, recursive: true });
  });

  test("stores the password sealed and hands it back only through passwordFor", () => {
    const password = fakeTenantPassword();

    const account = store.put({
      ats: "workday",
      email: "alex@example.test",
      password,
      tenant: "sampleco",
    });

    expect(account).toEqual({
      ats: "workday",
      createdAt: "2026-12-01T10:00:00.000Z",
      email: "alex@example.test",
      id: accountRowId("workday", "sampleco"),
      lastLoginAt: null,
      tenant: "sampleco",
    });

    expect(JSON.stringify(account)).not.toContain(password);
    expect(store.passwordFor("workday", "sampleco")).toBe(password);

    const [row] = database.db.select().from(atsAccounts).all();

    expect(row?.password).not.toContain(password);
    expect(row?.password.startsWith("v1.")).toBe(true);
    expect(row?.email).not.toContain("alex@example.test");
    expect(row?.email.startsWith("v1.")).toBe(true);
    expect(store.get("workday", "sampleco")?.email).toBe("alex@example.test");
  });

  test("keeps one account per (ats, tenant) and replaces the password in place", () => {
    const secondPassword = fakeTenantPassword();

    store.put({
      ats: "successfactors",
      email: "alex@example.test",
      password: fakeTenantPassword(),
      tenant: "sampleco",
    });

    store.put({
      ats: "successfactors",
      email: "alex@example.test",
      password: secondPassword,
      tenant: "sampleco",
    });

    expect(store.list()).toHaveLength(1);
    expect(store.passwordFor("successfactors", "sampleco")).toBe(
      secondPassword,
    );
  });

  test("records a login and forgets an account on request", () => {
    store.put({
      ats: "workday",
      email: "alex@example.test",
      password: fakeTenantPassword(),
      tenant: "sampleco",
    });

    expect(store.markLogin("workday", "sampleco")?.lastLoginAt).toBe(
      "2026-12-01T10:00:00.000Z",
    );
    expect(store.markLogin("workday", "missing")).toBeNull();

    expect(store.remove("workday", "sampleco")).toBe(true);
    expect(store.get("workday", "sampleco")).toBeNull();
    expect(store.passwordFor("workday", "sampleco")).toBeNull();
    expect(store.remove("workday", "sampleco")).toBe(false);
  });
});

describe("§12.1 account step outcomes", () => {
  test("reads the three outcomes a tenant can produce", () => {
    expect(
      classifyAccountText({ formPresent: false, text: "Welcome, Alex" }),
    ).toBe("created");

    expect(
      classifyAccountText({
        formPresent: true,
        text: "An account with this email already exists. Sign in instead.",
      }),
    ).toBe("account_exists");

    expect(
      classifyAccountText({
        formPresent: true,
        text: "Incorrect email or password.",
      }),
    ).toBe("login_failed");

    expect(classifyAccountText({ formPresent: true, text: "" })).toBe(
      "unknown",
    );
  });

  test("prefers 'account exists' over a login failure when a page says both", () => {
    expect(
      classifyAccountText({
        formPresent: true,
        text: "This email is already registered. Incorrect password.",
      }),
    ).toBe("account_exists");
  });
});

describeBrowser("§12.1 account step on the fixture tenants", () => {
  let driver: CamoufoxDriver;
  let profileDir: string;
  let workday: WorkdayFixtureTenant;
  let successFactors: SuccessFactorsFixtureSite;

  beforeAll(async () => {
    profileDir = mkdtempSync(join(tmpdir(), "overture-p13-accounts-browser-"));
    driver = new CamoufoxDriver({
      headless: "virtual",
      os: "linux",
      profileDir,
      windowSize: [1280, 900],
    });
    workday = await startWorkdayFixtureTenant();
    successFactors = await startSuccessFactorsFixtureSite();
  });

  afterAll(async () => {
    await driver.close();
    await workday.close();
    await successFactors.close();
    rmSync(profileDir, { force: true, recursive: true });
  });

  test("fills Workday's create-account step with the generated password", async () => {
    const page = await driver.open(`${workday.url}/apply/account`);
    const password = fakeTenantPassword();

    expect(
      await fillAccountSignup(page, {
        ats: "workday",
        email: "alex@example.test",
        password,
      }),
    ).toBe(true);

    expect(await page.locator("#email").inputValue()).toBe("alex@example.test");
    expect(await page.locator("#password").inputValue()).toBe(password);
    expect(await page.locator("#verifyPassword").inputValue()).toBe(password);
    expect(await readAccountOutcome(page, "workday")).toBe("unknown");
  });

  test("fills SuccessFactors' register form", async () => {
    const page = await driver.open(`${successFactors.url}/apply/account`);
    const password = fakeTenantPassword();

    expect(
      await fillAccountSignup(page, {
        ats: "successfactors",
        email: "alex@example.test",
        password,
      }),
    ).toBe(true);

    expect(await page.locator("#confirmPassword").inputValue()).toBe(password);
    expect(workday.state.accountLoads).toBeGreaterThan(0);
    expect(successFactors.state.accountLoads).toBeGreaterThan(0);
  });

  test("reads 'created' once the tenant has moved past its account step", async () => {
    const page = await driver.open(`${workday.url}/apply/application`);

    expect(await readAccountOutcome(page, "workday")).toBe("created");
  });
});
