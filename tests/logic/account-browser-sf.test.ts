/**
 * The SuccessFactors side of the account browser adapter on the recorded fixtures
 * (`docs/design/workday-sf-accounts.md` §10 tests 3, 4 and 7).
 *
 * SuccessFactors has no open-source candidate-site reference, so these fixture pages are the only rehearsal. Every
 * page is local and fake; no test creates an account on a real tenant.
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

import { createAccountPage } from "../../engine/src/ats/accounts/browser.ts";
import { fakeTenantPassword } from "./fake-credentials.ts";
import type { SuccessFactorsFixtureSite } from "./successfactors-fixture-server.ts";
import { startSuccessFactorsFixtureSite } from "./successfactors-fixture-server.ts";

setDefaultTimeout(180_000);

const describeBrowser = camoufoxBuildInstalled() ? describe : describe.skip;

describeBrowser("§10 SuccessFactors account pages on the fixtures", () => {
  let driver: CamoufoxDriver;
  let profileDir: string;
  let site: SuccessFactorsFixtureSite;

  beforeAll(async () => {
    profileDir = mkdtempSync(join(tmpdir(), "overture-account-sf-browser-"));
    driver = new CamoufoxDriver({
      headless: "virtual",
      os: "linux",
      profileDir,
      windowSize: [1280, 900],
    });
    site = await startSuccessFactorsFixtureSite();
  });

  afterAll(async () => {
    await driver.close();
    await site.close();
    rmSync(profileDir, { force: true, recursive: true });
  });

  test("creates with a trusted click and reaches the activation step", async () => {
    const page = createAccountPage(
      await driver.open(`${site.url}/apply/account`),
      "successfactors",
    );

    const password = fakeTenantPassword();

    expect(await page.step()).toEqual({ kind: "account_form" });
    expect(
      await page.fillAccount({ email: "alex@example.test", password }),
    ).toBe(true);
    expect(await page.acceptTerms()).toBe(true);

    await page.clickCreate();

    expect(await page.readOutcome()).toBe("verify_email");

    await page.close();
  });

  test("reads the in-use step and types an OTP", async () => {
    const exists = createAccountPage(
      await driver.open(`${site.url}/apply/register-exists`),
      "successfactors",
    );

    expect(await exists.readOutcome()).toBe("account_exists");

    await exists.close();

    const otp = createAccountPage(
      await driver.open(`${site.url}/apply/otp`),
      "successfactors",
    );

    expect(await otp.enterCode("654321")).toBe(true);

    await otp.close();
  });

  test("signs in with a stored account and reads the form", async () => {
    const page = createAccountPage(
      await driver.open(`${site.url}/apply/login`),
      "successfactors",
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
