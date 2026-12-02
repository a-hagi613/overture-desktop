import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

/**
 * In-app updates in a real browser (`docs/SPEC.md` §4.1). The dev build uses a fake updater that the spec installs on
 * the page before the app loads, so nothing reaches the network and nothing is installed. The fake records every call
 * it receives; these specs assert on that log, never on a real download or restart. Every version here is made up.
 */

const SCREENSHOT_DIR = join(
  import.meta.dirname,
  "..",
  "..",
  "test-results",
  "screenshots",
);

declare global {
  // The dev fake writes its call log here (`web/src/lib/app-updates-runtime.ts`); the specs read it back.
  var overtureFakeUpdaterCalls: string[] | undefined;
}

/** The fake's answers for one test. */
interface FakeFeed {
  readonly currentVersion: string;
  readonly available: string | null;
  readonly checkFails?: boolean;
  readonly downloadFails?: boolean;
  readonly submitting?: boolean;
}

const FEED_WITH_UPDATE: FakeFeed = {
  currentVersion: "0.1.0",
  available: "0.2.0",
};

/**
 * Installs the fake before the app loads, and sets the theme the screenshots use.
 * @param page The page under test.
 * @param feed What the fake feed answers.
 * @param theme The theme to apply.
 */
async function installFake(
  page: Page,
  feed: FakeFeed,
  theme: "light" | "dark" = "light",
): Promise<void> {
  await page.addInitScript(
    (value: { feed: FakeFeed; theme: string }) => {
      globalThis.localStorage.setItem("overture.theme", value.theme);
      Object.assign(globalThis, { overtureFakeUpdater: value.feed });
    },
    { feed, theme },
  );
}

/**
 * The calls the fake has seen, in order.
 * @param page The page under test.
 * @returns The recorded call names.
 */
async function fakeCalls(page: Page): Promise<string[]> {
  return page.evaluate(() => globalThis.overtureFakeUpdaterCalls ?? []);
}

/**
 * Saves a screenshot of the About section or the banner, for the PR.
 * @param page The page under test.
 * @param name The file name without extension.
 * @param width The viewport width.
 */
async function snap(page: Page, name: string, width: number): Promise<void> {
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
  // The banner sits at the top of the content area; scroll there so it is in the frame.
  await page.evaluate(() => {
    globalThis.scrollTo(0, 0);
  });
  await page.screenshot({
    path: join(SCREENSHOT_DIR, `${name}-${String(width)}.png`),
    fullPage: false,
  });
}

test.describe("in-app updates", () => {
  test("About shows the version, and an update is downloaded only when asked", async ({
    page,
  }) => {
    await installFake(page, FEED_WITH_UPDATE);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/profile/account/security#settings-about");

    await expect(
      page.getByRole("heading", { name: "About Overture", level: 2 }),
    ).toBeVisible();
    await expect(page.getByText("Version 0.1.0")).toBeVisible();
    await expect(page.getByText("Not checked yet.")).toBeVisible();

    await page.getByRole("button", { name: "Check for updates" }).click();

    await expect(
      page.getByText("Overture 0.2.0 is downloaded. Restart to update."),
    ).toBeVisible();
    await expect.poll(async () => fakeCalls(page)).toContain("download");
    expect(await fakeCalls(page)).not.toContain("install");
    expect(await fakeCalls(page)).not.toContain("relaunch");

    await snap(page, "settings-about-light", 1280);
  });

  test("the banner offers Restart now and Later, and Later hides it", async ({
    page,
  }) => {
    await installFake(page, FEED_WITH_UPDATE);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/profile/account/security#settings-about");
    await page.getByRole("button", { name: "Check for updates" }).click();

    const banner = page.getByRole("region", { name: "Update" });

    await expect(
      banner.getByText("Overture 0.2.0 is ready. Restart to update."),
    ).toBeVisible();
    await expect(
      banner.getByRole("button", { name: "Restart now" }),
    ).toBeVisible();
    await snap(page, "update-banner-light", 1280);

    await banner.getByRole("button", { name: "Later" }).click();

    await expect(banner).toBeHidden();
    await expect(
      page.getByText("Overture 0.2.0 is downloaded. Restart to update."),
    ).toBeVisible();
  });

  test("Restart now installs and relaunches when no application is submitting", async ({
    page,
  }) => {
    await installFake(page, FEED_WITH_UPDATE);
    await page.goto("/profile/account/security#settings-about");
    await page.getByRole("button", { name: "Check for updates" }).click();

    await page
      .getByRole("region", { name: "Update" })
      .getByRole("button", { name: "Restart now" })
      .click();

    await expect
      .poll(async () => fakeCalls(page))
      .toEqual([
        "check",
        "download",
        "submissionRunning",
        "install",
        "relaunch",
      ]);
  });

  test("Restart waits while an application is submitting, and says so", async ({
    page,
  }) => {
    await installFake(page, { ...FEED_WITH_UPDATE, submitting: true });
    await page.goto("/profile/account/security#settings-about");
    await page.getByRole("button", { name: "Check for updates" }).click();

    await page
      .getByRole("region", { name: "Update" })
      .getByRole("button", { name: "Restart now" })
      .click();

    await expect(
      page.getByText(
        "An application is being submitted. Restart when it finishes.",
      ),
    ).toBeVisible();
    const calls = await fakeCalls(page);
    expect(calls).toContain("submissionRunning");
    expect(calls).not.toContain("install");
    expect(calls).not.toContain("relaunch");
  });

  test("a failed check is one quiet line in Settings, never a dialog", async ({
    page,
  }) => {
    await installFake(page, { ...FEED_WITH_UPDATE, checkFails: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/profile/account/security#settings-about");

    await page.getByRole("button", { name: "Check for updates" }).click();

    await expect(
      page.getByText(
        "Could not check for updates. Overture will try again in six hours.",
      ),
    ).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Update" })).toHaveCount(0);

    await snap(page, "settings-about-light", 390);
  });

  test("dark theme About and banner render for the screenshots", async ({
    page,
  }) => {
    await installFake(page, FEED_WITH_UPDATE, "dark");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/profile/account/security#settings-about");
    await page.getByRole("button", { name: "Check for updates" }).click();

    await expect(page.getByRole("region", { name: "Update" })).toBeVisible();
    await snap(page, "update-banner-dark", 390);
  });
});
