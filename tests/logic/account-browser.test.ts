/**
 * The Workday side of the account browser adapter on the recorded fixtures
 * (`docs/design/workday-sf-accounts.md` §10 tests 3, 4 and 7).
 *
 * Every page is local, PII-free and fake. No test creates an account on a real tenant, and the fixture records a
 * post only when a test clicks the button itself.
 */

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

import {
  CamoufoxDriver,
  camoufoxBuildInstalled,
} from "@overture/engine/browser";

import {
  createAccountPage,
  detectChallenge,
} from "../../engine/src/ats/accounts/browser.ts";
import { fakeTenantPassword } from "./fake-credentials.ts";
import type { WorkdayFixtureTenant } from "./workday-fixture-server.ts";
import { startWorkdayFixtureTenant } from "./workday-fixture-server.ts";

setDefaultTimeout(180_000);

const describeBrowser = camoufoxBuildInstalled() ? describe : describe.skip;

describeBrowser("§10 Workday account pages on the fixtures", () => {
  let driver: CamoufoxDriver;
  let profileDir: string;
  let workday: WorkdayFixtureTenant;

  beforeAll(async () => {
    profileDir = mkdtempSync(join(tmpdir(), "overture-account-browser-"));
    driver = new CamoufoxDriver({
      headless: "virtual",
      os: "linux",
      profileDir,
      windowSize: [1280, 900],
    });
    workday = await startWorkdayFixtureTenant();
  });

  afterAll(async () => {
    await driver.close();
    await workday.close();
    rmSync(profileDir, { force: true, recursive: true });
  });

  test("creates with a trusted click and reads the form", async () => {
    const page = createAccountPage(
      await driver.open(`${workday.url}/apply/account`),
      "workday",
    );

    const password = fakeTenantPassword();

    expect(await page.step()).toEqual({ kind: "account_form" });
    expect(
      await detectChallenge(await driver.open(`${workday.url}/apply/account`)),
    ).toEqual({ present: false, provider: null });
    expect(
      await page.fillAccount({ email: "alex@example.test", password }),
    ).toBe(true);
    expect(await page.acceptTerms()).toBe(true);

    await page.clickCreate();

    expect(await page.readOutcome()).toBe("created");

    const form = await page.readForm();

    expect(form.kind).toBe("questions");

    await page.close();
  });

  test("reads the verification, lock and in-use steps", async () => {
    const verify = createAccountPage(
      await driver.open(`${workday.url}/apply/account-verify`),
      "workday",
    );

    expect(await verify.step()).toEqual({ kind: "verify_email" });

    await verify.close();

    const locked = createAccountPage(
      await driver.open(`${workday.url}/apply/account-locked`),
      "workday",
    );

    expect(await locked.step()).toEqual({ kind: "locked" });

    await locked.close();

    const exists = createAccountPage(
      await driver.open(`${workday.url}/apply/account-exists`),
      "workday",
    );

    expect(await exists.readOutcome()).toBe("account_exists");

    await exists.close();
  });

  test("types a code into the tenant's own field", async () => {
    const page = createAccountPage(
      await driver.open(`${workday.url}/apply/verify-code`),
      "workday",
    );

    expect(await page.enterCode("123456")).toBe(true);

    await page.close();
  });

  test("signs in with a stored account and reads the form", async () => {
    const page = createAccountPage(
      await driver.open(`${workday.url}/apply/sign-in`),
      "workday",
    );

    expect(
      await page.signIn({
        email: "alex@example.test",
        password: fakeTenantPassword(),
      }),
    ).toBe("created");

    await page.close();
  });
});
